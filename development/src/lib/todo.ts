import { invoke } from "@tauri-apps/api/core";
import { FileNode } from "@/lib/workspace";

export interface AtomicSubtask {
  id: string;
  titleEn: string;
  description: string;
  completed: boolean;
}

export interface AtomicTask {
  id: string;
  titleEn: string;
  description: string;
  status: "pending" | "in_progress" | "done";
  splitCount: number;
  subtasks: AtomicSubtask[];
}

export interface DiffSummary {
  fileName: string;
  hasChanges: boolean;
  addedLines: number;
  removedLines: number;
  unifiedDiff: string;
  truncated: boolean;
}

export interface DiffSyncResult {
  completedTaskIds: string[];
  completedSubtaskIds: string[];
  feedback: string;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Collects candidate planning documents (.md / .txt) from the file tree without reading them. */
export function findCandidatePlanningDocs(nodes: FileNode[]): FileNode[] {
  const results: FileNode[] = [];
  const walk = (items: FileNode[]) => {
    for (const item of items) {
      if (item.is_dir && item.children) {
        walk(item.children);
      } else if (!item.is_dir) {
        const lower = item.name.toLowerCase();
        if (lower.endsWith(".md") || lower.endsWith(".txt")) {
          results.push(item);
        }
      }
    }
  };
  walk(nodes);
  return results.slice(0, 12);
}

export async function computeDiff(
  fileName: string,
  oldContent: string,
  newContent: string
): Promise<DiffSummary> {
  if (!isTauriRuntime()) {
    return {
      fileName,
      hasChanges: oldContent !== newContent,
      addedLines: 0,
      removedLines: 0,
      unifiedDiff: "",
      truncated: false,
    };
  }
  return invoke<DiffSummary>("compute_diff", {
    fileName,
    oldContent,
    newContent,
  });
}

export async function generateAtomicPlan(
  goal: string,
  docPaths: string[]
): Promise<[AtomicTask[], string[]]> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime required to generate tasks with Ollama.");
  }
  return invoke<[AtomicTask[], string[]]>("todo_generate_plan", {
    goal,
    docPaths,
  });
}

export async function syncTodoWithDiff(
  tasks: AtomicTask[],
  fileName: string,
  oldContent: string,
  newContent: string
): Promise<DiffSyncResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime required for diff-based task sync.");
  }
  return invoke<DiffSyncResult>("todo_sync_with_diff", {
    tasks,
    fileName,
    oldContent,
    newContent,
  });
}

export async function splitStuckTask(
  task: AtomicTask,
  currentSnippet: string | null
): Promise<AtomicSubtask[]> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime required to split a stuck task.");
  }
  return invoke<AtomicSubtask[]>("todo_split_stuck_task", {
    task,
    currentSnippet,
  });
}
