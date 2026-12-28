import { beforeEach, describe, expect, it, vi } from "vitest";
import * as todoLib from "@/lib/todo";
import { useTodoStore } from "@/store/todoStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useChatStore } from "@/store/chatStore";
import { useConfigStore } from "@/store/configStore";

describe("todoStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useTodoStore.getState().resetTodos();
    useTodoStore.setState({
      isGenerating: false,
      isSyncing: false,
      isSplitting: false,
      splittingTaskIds: [],
    });
    useChatStore.setState({ messages: [] });
    useWorkspaceStore.setState({
      openTabs: [
        {
          id: "tab-1",
          kind: "file",
          path: "/proj/main.ts",
          name: "main.ts",
          content: "const x = 1;\n",
          dirty: false,
        },
      ],
      activeTabId: "tab-1",
      cursor: { line: 1, col: 1, selectedText: "" },
      contextFiles: [],
    });
  });

  it("advances next pending task to in_progress when active task is completed", () => {
    useTodoStore.setState({
      tasks: [
        {
          id: "t1",
          titleEn: "Create Config Loader",
          description: "اقرأ ملف الإعدادات",
          status: "in_progress",
          splitCount: 0,
          subtasks: [],
        },
        {
          id: "t2",
          titleEn: "Build Explorer Tree",
          description: "اعرض شجرة الملفات",
          status: "pending",
          splitCount: 0,
          subtasks: [],
        },
      ],
    });

    useTodoStore.getState().toggleTaskDone("t1");
    const tasks = useTodoStore.getState().tasks;
    expect(tasks[0].status).toBe("done");
    expect(tasks[1].status).toBe("in_progress");

    // Toggling a done task back to pending works cleanly
    useTodoStore.getState().toggleTaskDone("t1");
    expect(useTodoStore.getState().tasks[0].status).toBe("pending");
  });

  it("completes parent task automatically when all subtasks are checked off and reopens when unchecked", () => {
    useTodoStore.setState({
      tasks: [
        {
          id: "t1",
          titleEn: "Implement Parser",
          description: "بناء المحلل",
          status: "in_progress",
          splitCount: 1,
          subtasks: [
            { id: "s1", titleEn: "Step 1", description: "خطوة 1", completed: false },
            { id: "s2", titleEn: "Step 2", description: "خطوة 2", completed: false },
          ],
        },
      ],
    });

    useTodoStore.getState().toggleSubtaskDone("t1", "s1");
    expect(useTodoStore.getState().tasks[0].status).toBe("in_progress");

    useTodoStore.getState().toggleSubtaskDone("t1", "s2");
    expect(useTodoStore.getState().tasks[0].status).toBe("done");

    useTodoStore.getState().toggleSubtaskDone("t1", "s2");
    expect(useTodoStore.getState().tasks[0].status).toBe("in_progress");
  });

  it("generates atomic plan, snapshots open tabs, sets contextFiles, and handles errors", async () => {
    vi.spyOn(todoLib, "generateAtomicPlan").mockResolvedValueOnce([
      [
        { id: "t1", titleEn: "Task 1", description: "Desc 1", status: "pending", splitCount: 0, subtasks: [] },
        { id: "t2", titleEn: "Task 2", description: "Desc 2", status: "pending", splitCount: 0, subtasks: [] },
      ],
      ["SPEC.md"],
    ]);

    await useTodoStore.getState().generatePlan("Build feature", ["SPEC.md"]);
    expect(useTodoStore.getState().tasks[0].status).toBe("in_progress");
    expect(useTodoStore.getState().syncedSnapshots["tab-1"]).toBe("const x = 1;\n");
    expect(useWorkspaceStore.getState().contextFiles).toEqual(["SPEC.md"]);

    // Guard when already generating
    useTodoStore.setState({ isGenerating: true });
    await useTodoStore.getState().generatePlan("Ignored", []);
    expect(todoLib.generateAtomicPlan).toHaveBeenCalledTimes(1);
    useTodoStore.setState({ isGenerating: false });

    // Error handling
    vi.spyOn(todoLib, "generateAtomicPlan").mockRejectedValueOnce(new Error("llm fail"));
    await useTodoStore.getState().generatePlan("Fail", []);
    expect(useTodoStore.getState().error).toBe("llm fail");
    useTodoStore.getState().clearError();
    expect(useTodoStore.getState().error).toBeNull();
  });

  it("syncs diff against active tab, marks tasks/subtasks complete, posts agent note, and handles unchanged/errors", async () => {
    useTodoStore.setState({
      tasks: [
        {
          id: "t1",
          titleEn: "Task 1",
          description: "d1",
          status: "in_progress",
          splitCount: 0,
          subtasks: [{ id: "s1", titleEn: "Sub 1", description: "sd1", completed: false }],
        },
      ],
      syncedSnapshots: { "tab-1": "const x = 1;\n" },
    });

    // Unchanged content skips IPC call
    const syncSpy = vi.spyOn(todoLib, "syncTodoWithDiff");
    await useTodoStore.getState().syncNow();
    expect(syncSpy).not.toHaveBeenCalled();

    // Modified content calls syncTodoWithDiff and marks complete + pushes note
    useWorkspaceStore.setState((s) => ({
      openTabs: s.openTabs.map((t) => ({ ...t, content: "const x = 2;\n" })),
    }));
    syncSpy.mockResolvedValueOnce({
      completedTaskIds: [],
      completedSubtaskIds: ["s1"],
      feedback: "Great progress!",
    });

    await useTodoStore.getState().syncNow();
    expect(useTodoStore.getState().tasks[0].status).toBe("done");
    expect(useChatStore.getState().messages.some((m) => m.content === "Great progress!")).toBe(true);

    // Error path
    useWorkspaceStore.setState((s) => ({
      openTabs: s.openTabs.map((t) => ({ ...t, content: "const x = 3;\n" })),
    }));
    syncSpy.mockRejectedValueOnce(new Error("sync boom"));
    await useTodoStore.getState().syncNow();
    expect(useTodoStore.getState().error).toBe("sync boom");
  });

  it("splits stuck task manually and automatically via stuck timer, including Arabic note and error path", async () => {
    useTodoStore.setState({
      tasks: [
        {
          id: "t1",
          titleEn: "Stuck Task",
          description: "مهمة متعثرة",
          status: "in_progress",
          splitCount: 0,
          subtasks: [],
        },
      ],
      activeTaskElapsedMs: 0,
    });

    vi.spyOn(todoLib, "splitStuckTask").mockResolvedValueOnce([
      { id: "sub-a", titleEn: "Part A", description: "A", completed: false },
    ]);
    useConfigStore.setState({
      config: { editor: { chat_language: "ar" } } as never,
    });

    // Tick under threshold accumulates
    useTodoStore.getState().tickStuckTimer(10000, 30000, 2);
    expect(useTodoStore.getState().activeTaskElapsedMs).toBe(10000);

    // Tick crossing threshold triggers auto split
    useTodoStore.getState().tickStuckTimer(25000, 30000, 2);
    await vi.waitFor(() => {
      expect(useTodoStore.getState().tasks[0].splitCount).toBe(1);
    });
    expect(useChatStore.getState().messages.some((m) => m.content.includes("لاحظت"))).toBe(true);

    // Error path on second split
    vi.spyOn(todoLib, "splitStuckTask").mockRejectedValueOnce(new Error("split err"));
    await useTodoStore.getState().splitTask("t1", 2, false);
    expect(useTodoStore.getState().error).toBe("split err");
    expect(useTodoStore.getState().isSplitting).toBe(false);

    // At maxSplits=1 -> timer does not advance
    useTodoStore.getState().tickStuckTimer(5000, 30000, 1);
    expect(useTodoStore.getState().activeTaskElapsedMs).toBe(0);
  });

  it("applies mentor actions: set_tasks, add_tasks, and complete_tasks by id and title", () => {
    expect(useTodoStore.getState().applyMentorActions([])).toBeNull();

    const summary = useTodoStore.getState().applyMentorActions([
      {
        action: "set_tasks",
        tasks: [
          { title: "Write Lexer", description: "Tokenize input" },
          { title: "Write Parser", description: "Parse AST" },
        ],
      },
      {
        action: "add_tasks",
        tasks: [{ title: "Write Tests", description: "Cover edge cases" }],
      },
      {
        action: "complete_tasks",
        taskIds: ["task-1"],
        titles: ["parser"],
      },
    ]);

    expect(summary).toContain("Updated 2 atomic tasks");
    expect(summary).toContain("Added 1 atomic task");
    expect(summary).toContain("Marked 2 tasks complete");
    const tasks = useTodoStore.getState().tasks;
    expect(tasks[0].status).toBe("done");
    expect(tasks[1].status).toBe("done");
    expect(tasks[2].status).toBe("in_progress");
  });
});
