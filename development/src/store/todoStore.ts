import { create } from "zustand";
import {
  AtomicTask,
  generateAtomicPlan,
  splitStuckTask,
  syncTodoWithDiff,
} from "@/lib/todo";
import { extractSurroundingSnippet } from "@/lib/editorLanguages";
import { useChatStore } from "@/store/chatStore";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { MentorTodoAction } from "@/lib/mentorActions";

interface TodoState {
  tasks: AtomicTask[];
  isGenerating: boolean;
  isSyncing: boolean;
  isSplitting: boolean;
  splittingTaskIds: string[];
  lastSyncedAt: number | null;
  syncedSnapshots: Record<string, string>;
  activeTaskElapsedMs: number;
  error: string | null;

  generatePlan: (goal: string, docPaths: string[]) => Promise<void>;
  syncNow: () => Promise<void>;
  splitTask: (taskId: string, maxSplits: number, autoTriggered?: boolean) => Promise<void>;
  toggleTaskDone: (taskId: string) => void;
  toggleSubtaskDone: (taskId: string, subtaskId: string) => void;
  tickStuckTimer: (deltaMs: number, thresholdMs: number, maxSplits: number) => void;
  applyMentorActions: (actions: MentorTodoAction[]) => string | null;
  resetTodos: () => void;
  clearError: () => void;
}

function advanceActiveTask(tasks: AtomicTask[]): AtomicTask[] {
  let hasActive = tasks.some((t) => t.status === "in_progress");
  return tasks.map((t): AtomicTask => {
    if (!hasActive && t.status === "pending") {
      hasActive = true;
      return { ...t, status: "in_progress" };
    }
    return t;
  });
}

function pushAgentSystemNote(content: string, contextFiles: string[] = []) {
  useChatStore.setState((state) => ({
    messages: [
      ...state.messages,
      {
        id: `agent-note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: "assistant",
        content,
        contextFiles,
        createdAt: Date.now(),
        isStreaming: false,
        error: null,
      },
    ],
  }));
}

export const useTodoStore = create<TodoState>((set, get) => ({
  tasks: [],
  isGenerating: false,
  isSyncing: false,
  isSplitting: false,
  splittingTaskIds: [],
  lastSyncedAt: null,
  syncedSnapshots: {},
  activeTaskElapsedMs: 0,
  error: null,

  generatePlan: async (goal: string, docPaths: string[]) => {
    if (get().isGenerating) return;
    set({ isGenerating: true, error: null });
    try {
      const [tasks, readNames] = await generateAtomicPlan(goal, docPaths);
      const ws = useWorkspaceStore.getState();
      const snapshots: Record<string, string> = {};
      for (const tab of ws.openTabs) {
        snapshots[tab.id] = tab.content;
      }

      if (readNames.length > 0) {
        useWorkspaceStore.setState({ contextFiles: readNames });
      }

      set({
        tasks: advanceActiveTask(tasks),
        isGenerating: false,
        syncedSnapshots: snapshots,
        activeTaskElapsedMs: 0,
        lastSyncedAt: Date.now(),
      });
    } catch (err) {
      set({
        isGenerating: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  syncNow: async () => {
    const { tasks, isSyncing, syncedSnapshots } = get();
    if (isSyncing || tasks.length === 0) return;

    const ws = useWorkspaceStore.getState();
    const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId);
    if (!activeTab) return;

    const previousContent = syncedSnapshots[activeTab.id] ?? "";
    if (previousContent === activeTab.content) {
      set({ lastSyncedAt: Date.now() });
      return;
    }

    set({ isSyncing: true, error: null });
    try {
      const result = await syncTodoWithDiff(
        tasks,
        activeTab.name,
        previousContent,
        activeTab.content
      );

      useWorkspaceStore.setState({ contextFiles: [activeTab.name] });

      const completedTaskSet = new Set(result.completedTaskIds);
      const completedSubSet = new Set(result.completedSubtaskIds);

      const updatedTasks = advanceActiveTask(
        tasks.map((task): AtomicTask => {
          const nextSubs = task.subtasks.map((sub) =>
            completedSubSet.has(sub.id) ? { ...sub, completed: true } : sub
          );
          const allSubsDone =
            nextSubs.length > 0 && nextSubs.every((s) => s.completed);
          const isDone =
            task.status === "done" ||
            completedTaskSet.has(task.id) ||
            allSubsDone;
          return {
            ...task,
            status: isDone ? "done" : task.status,
            subtasks: nextSubs,
          };
        })
      );

      const madeProgress =
        result.completedTaskIds.length > 0 ||
        result.completedSubtaskIds.length > 0;

      set((state) => ({
        tasks: updatedTasks,
        isSyncing: false,
        lastSyncedAt: Date.now(),
        activeTaskElapsedMs: madeProgress ? 0 : state.activeTaskElapsedMs,
        syncedSnapshots: {
          ...state.syncedSnapshots,
          [activeTab.id]: activeTab.content,
        },
      }));

      if (result.feedback.trim()) {
        pushAgentSystemNote(result.feedback.trim(), [activeTab.name]);
      }
    } catch (err) {
      set({
        isSyncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  splitTask: async (taskId: string, maxSplits: number, autoTriggered = false) => {
    const { tasks, splittingTaskIds } = get();
    if (splittingTaskIds.includes(taskId)) return;
    const target = tasks.find((t) => t.id === taskId);
    if (!target || target.status === "done" || target.splitCount >= maxSplits) {
      return;
    }

    const ws = useWorkspaceStore.getState();
    const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId);
    const snippet = activeTab
      ? extractSurroundingSnippet(activeTab.content, ws.cursor.line)
      : null;

    set((state) => {
      const nextIds = state.splittingTaskIds.includes(taskId)
        ? state.splittingTaskIds
        : [...state.splittingTaskIds, taskId];
      return { isSplitting: nextIds.length > 0, splittingTaskIds: nextIds, error: null };
    });
    try {
      const newSubs = await splitStuckTask(target, snippet);
      set((state) => {
        const nextIds = state.splittingTaskIds.filter((id) => id !== taskId);
        return {
          isSplitting: nextIds.length > 0,
          splittingTaskIds: nextIds,
          activeTaskElapsedMs: 0,
          tasks: state.tasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  splitCount: t.splitCount + 1,
                  subtasks: [...t.subtasks, ...newSubs],
                }
              : t
          ),
        };
      });

      if (autoTriggered) {
        const isAr = useConfigStore.getState().config?.editor.chat_language === "ar";
        pushAgentSystemNote(
          isAr
            ? `لاحظت أنك قضيت وقتاً على مهمة "${target.titleEn}"، فقسّمتها لك إلى ${newSubs.length} خطوات أصغر داخل قائمة المهام الذرية لتسهيل التقدم.`
            : `I noticed you spent some time on "${target.titleEn}", so I broke it into ${newSubs.length} smaller steps in Atomic To-Do to make progress easier.`
        );
      }
    } catch (err) {
      set((state) => {
        const nextIds = state.splittingTaskIds.filter((id) => id !== taskId);
        return {
          isSplitting: nextIds.length > 0,
          splittingTaskIds: nextIds,
          error: err instanceof Error ? err.message : String(err),
        };
      });
    }
  },

  toggleTaskDone: (taskId: string) => {
    set((state) => {
      const next: AtomicTask[] = state.tasks.map((t): AtomicTask => {
        if (t.id !== taskId) return t;
        const nextStatus: AtomicTask["status"] =
          t.status === "done" ? "pending" : "done";
        return {
          ...t,
          status: nextStatus,
          subtasks: t.subtasks.map((s) => ({
            ...s,
            completed: nextStatus === "done",
          })),
        };
      });
      return {
        tasks: advanceActiveTask(next),
        activeTaskElapsedMs: 0,
      };
    });
  },

  toggleSubtaskDone: (taskId: string, subtaskId: string) => {
    set((state) => {
      const next: AtomicTask[] = state.tasks.map((t): AtomicTask => {
        if (t.id !== taskId) return t;
        const subs = t.subtasks.map((s) =>
          s.id === subtaskId ? { ...s, completed: !s.completed } : s
        );
        const allDone = subs.length > 0 && subs.every((s) => s.completed);
        const nextStatus: AtomicTask["status"] = allDone
          ? "done"
          : t.status === "done"
          ? "in_progress"
          : t.status;
        return {
          ...t,
          status: nextStatus,
          subtasks: subs,
        };
      });
      return { tasks: advanceActiveTask(next) };
    });
  },

  tickStuckTimer: (deltaMs: number, thresholdMs: number, maxSplits: number) => {
    const { tasks, isSplitting, isSyncing, activeTaskElapsedMs } = get();
    if (isSplitting || isSyncing || tasks.length === 0) return;

    const activeTask = tasks.find((t) => t.status !== "done");
    if (!activeTask || activeTask.splitCount >= maxSplits) return;

    const nextElapsed = activeTaskElapsedMs + deltaMs;
    if (nextElapsed >= thresholdMs) {
      set({ activeTaskElapsedMs: 0 });
      void get().splitTask(activeTask.id, maxSplits, true);
    } else {
      set({ activeTaskElapsedMs: nextElapsed });
    }
  },

  applyMentorActions: (actions: MentorTodoAction[]) => {
    if (!actions.length) return null;
    let current = [...get().tasks];
    let addedCount = 0;
    let replacedCount = 0;
    let completedCount = 0;

    for (const act of actions) {
      if (act.action === "set_tasks") {
        current = act.tasks.map((t, idx): AtomicTask => ({
          id: `task-${idx + 1}`,
          titleEn: t.title,
          description: t.description,
          status: idx === 0 ? "in_progress" : "pending",
          subtasks: [],
          splitCount: 0,
        }));
        replacedCount += current.length;
      } else if (act.action === "add_tasks") {
        const startIdx = current.length;
        const appended: AtomicTask[] = act.tasks.map((t, idx) => ({
          id: `task-${startIdx + idx + 1}-${Date.now().toString(36).slice(-3)}`,
          titleEn: t.title,
          description: t.description,
          status: "pending",
          subtasks: [],
          splitCount: 0,
        }));
        current = [...current, ...appended];
        addedCount += appended.length;
      } else if (act.action === "complete_tasks") {
        const idSet = new Set((act.taskIds ?? []).map((id) => id.trim().toLowerCase()));
        const titleSet = new Set((act.titles ?? []).map((t) => t.trim().toLowerCase()));
        current = current.map((task): AtomicTask => {
          if (task.status === "done") return task;
          const matchById = idSet.has(task.id.toLowerCase());
          const matchByTitle =
            titleSet.size > 0 &&
            Array.from(titleSet).some(
              (needle) =>
                task.titleEn.toLowerCase().includes(needle) ||
                needle.includes(task.titleEn.toLowerCase())
            );
          if (matchById || matchByTitle) {
            completedCount += 1;
            return {
              ...task,
              status: "done",
              subtasks: task.subtasks.map((s) => ({ ...s, completed: true })),
            };
          }
          return task;
        });
      }
    }

    const ws = useWorkspaceStore.getState();
    const snapshots: Record<string, string> = { ...get().syncedSnapshots };
    for (const tab of ws.openTabs) {
      snapshots[tab.id] = tab.content;
    }

    set({
      tasks: advanceActiveTask(current),
      syncedSnapshots: snapshots,
      activeTaskElapsedMs: 0,
      lastSyncedAt: Date.now(),
      error: null,
    });

    const parts: string[] = [];
    if (replacedCount > 0) parts.push(`Updated ${replacedCount} atomic task${replacedCount === 1 ? "" : "s"}`);
    if (addedCount > 0) parts.push(`Added ${addedCount} atomic task${addedCount === 1 ? "" : "s"}`);
    if (completedCount > 0) parts.push(`Marked ${completedCount} task${completedCount === 1 ? "" : "s"} complete`);
    return parts.length > 0 ? parts.join(" · ") : null;
  },

  resetTodos: () =>
    set({
      tasks: [],
      syncedSnapshots: {},
      activeTaskElapsedMs: 0,
      lastSyncedAt: null,
      error: null,
    }),

  clearError: () => set({ error: null }),
}));
