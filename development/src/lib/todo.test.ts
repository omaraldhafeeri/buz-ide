// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  computeDiff,
  findCandidatePlanningDocs,
  generateAtomicPlan,
  splitStuckTask,
  syncTodoWithDiff,
  type AtomicTask,
} from "@/lib/todo";
import { FileNode } from "@/lib/workspace";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

describe("findCandidatePlanningDocs", () => {
  it("finds nested .md and .txt planning documents without code files", () => {
    const tree: FileNode[] = [
      {
        name: "docs",
        path: "/proj/docs",
        is_dir: true,
        children: [
          { name: "PRD.md", path: "/proj/docs/PRD.md", is_dir: false },
          { name: "notes.txt", path: "/proj/docs/notes.txt", is_dir: false },
        ],
      },
      { name: "main.py", path: "/proj/main.py", is_dir: false },
      { name: "README.md", path: "/proj/README.md", is_dir: false },
    ];

    const docs = findCandidatePlanningDocs(tree);
    expect(docs.map((d) => d.name)).toEqual(["PRD.md", "notes.txt", "README.md"]);
  });
});

describe("todo IPC & browser fallback", () => {
  const sampleTask: AtomicTask = {
    id: "t1",
    titleEn: "Write tests",
    description: "Add unit tests",
    status: "pending",
    splitCount: 0,
    subtasks: [],
  };

  beforeEach(() => {
    mockedInvoke.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("returns fallback diff in browser mode and throws for AI commands outside desktop", async () => {
    const unchanged = await computeDiff("app.ts", "a", "a");
    expect(unchanged).toEqual({
      fileName: "app.ts",
      hasChanges: false,
      addedLines: 0,
      removedLines: 0,
      unifiedDiff: "",
      truncated: false,
    });

    const changed = await computeDiff("app.ts", "a", "b");
    expect(changed.hasChanges).toBe(true);

    await expect(generateAtomicPlan("Build auth", [])).rejects.toThrow(/Tauri runtime required/i);
    await expect(syncTodoWithDiff([], "app.ts", "a", "b")).rejects.toThrow(/Tauri runtime required/i);
    await expect(splitStuckTask(sampleTask, "code")).rejects.toThrow(/Tauri runtime required/i);
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("invokes Tauri backend commands for diff, plan, sync, and split", async () => {
    setTauri(true);

    mockedInvoke
      .mockResolvedValueOnce({
        fileName: "a.ts",
        hasChanges: true,
        addedLines: 2,
        removedLines: 1,
        unifiedDiff: "+line",
        truncated: false,
      })
      .mockResolvedValueOnce([[sampleTask], ["/proj/PLAN.md"]])
      .mockResolvedValueOnce({
        completedTaskIds: ["t1"],
        completedSubtaskIds: [],
        feedback: "Done",
      })
      .mockResolvedValueOnce([
        { id: "t1a", titleEn: "Step 1", description: "Start", completed: false },
      ]);

    const diff = await computeDiff("a.ts", "old", "new");
    expect(diff.addedLines).toBe(2);
    expect(mockedInvoke).toHaveBeenCalledWith("compute_diff", {
      fileName: "a.ts",
      oldContent: "old",
      newContent: "new",
    });

    const [tasks, docsUsed] = await generateAtomicPlan("Ship v1", ["/proj/PLAN.md"]);
    expect(tasks).toEqual([sampleTask]);
    expect(docsUsed).toEqual(["/proj/PLAN.md"]);
    expect(mockedInvoke).toHaveBeenCalledWith("todo_generate_plan", {
      goal: "Ship v1",
      docPaths: ["/proj/PLAN.md"],
    });

    const synced = await syncTodoWithDiff([sampleTask], "a.ts", "old", "new");
    expect(synced.completedTaskIds).toEqual(["t1"]);
    expect(mockedInvoke).toHaveBeenCalledWith("todo_sync_with_diff", {
      tasks: [sampleTask],
      fileName: "a.ts",
      oldContent: "old",
      newContent: "new",
    });

    const subtasks = await splitStuckTask(sampleTask, "const x = 1;");
    expect(subtasks).toHaveLength(1);
    expect(mockedInvoke).toHaveBeenCalledWith("todo_split_stuck_task", {
      task: sampleTask,
      currentSnippet: "const x = 1;",
    });
  });
});
