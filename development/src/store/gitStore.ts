import { create } from "zustand";
import {
  fetchGitBranches,
  fetchGitLog,
  fetchGitStatus,
  generateAiCommitMessage,
  GitBranchInfo,
  GitCommitEntry,
  GitStatusResult,
  runGitCheckout,
  runGitCommit,
  runGitDiscard,
  runGitFetch,
  runGitInit,
  runGitPull,
  runGitPush,
  runGitStage,
  runGitStageAll,
  runGitUnstage,
  runGitUnstageAll,
} from "@/lib/git";

interface GitState {
  status: GitStatusResult | null;
  branches: GitBranchInfo[];
  commits: GitCommitEntry[];
  commitMessage: string;
  loading: boolean;
  syncing: boolean;
  generatingMessage: boolean;
  error: string | null;
  notice: string | null;

  setCommitMessage: (msg: string) => void;
  clearFeedback: () => void;
  refresh: () => Promise<void>;
  initRepo: () => Promise<void>;
  stageFile: (path: string) => Promise<void>;
  stageAll: () => Promise<void>;
  unstageFile: (path: string, origPath?: string | null) => Promise<void>;
  unstageAll: () => Promise<void>;
  discardFile: (path: string, untracked: boolean) => Promise<void>;
  commit: () => Promise<void>;
  checkoutBranch: (branch: string, create?: boolean) => Promise<void>;
  pull: () => Promise<void>;
  push: () => Promise<void>;
  fetch: () => Promise<void>;
  suggestCommitMessage: () => Promise<void>;
  reset: () => void;
}

export const useGitStore = create<GitState>((set, get) => ({
  status: null,
  branches: [],
  commits: [],
  commitMessage: "",
  loading: false,
  syncing: false,
  generatingMessage: false,
  error: null,
  notice: null,

  setCommitMessage: (msg) => set({ commitMessage: msg }),
  clearFeedback: () => set({ error: null, notice: null }),

  refresh: async () => {
    set({ loading: true });
    try {
      const status = await fetchGitStatus();
      if (!status) {
        set({ loading: false });
        return;
      }
      if (!status.isRepo) {
        set({ status, branches: [], commits: [], loading: false, error: null });
        return;
      }
      const [branches, commits] = await Promise.all([
        fetchGitBranches().catch(() => []),
        fetchGitLog(15).catch(() => []),
      ]);
      set({ status, branches, commits, loading: false, error: null });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  initRepo: async () => {
    set({ error: null, notice: null });
    try {
      await runGitInit();
      set({ notice: "Initialized empty Git repository." });
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  stageFile: async (path) => {
    set({ error: null, notice: null });
    try {
      await runGitStage([path]);
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  stageAll: async () => {
    set({ error: null, notice: null });
    try {
      await runGitStageAll();
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  unstageFile: async (path, origPath) => {
    set({ error: null, notice: null });
    try {
      const targets = origPath ? [path, origPath] : [path];
      await runGitUnstage(targets);
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  unstageAll: async () => {
    set({ error: null, notice: null });
    try {
      await runGitUnstageAll();
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  discardFile: async (path, untracked) => {
    set({ error: null, notice: null });
    try {
      await runGitDiscard(path, untracked);
      await get().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  commit: async () => {
    const { commitMessage, status } = get();
    const trimmed = commitMessage.trim();
    if (!trimmed) {
      set({ error: "Enter a commit message first." });
      return;
    }
    set({ error: null, notice: null, syncing: true });
    try {
      // If nothing is staged yet but there are unstaged changes, stage all automatically (VS Code convenience)
      if (status && status.staged.length === 0 && status.unstaged.length > 0) {
        await runGitStageAll();
      }
      await runGitCommit(trimmed);
      set({ commitMessage: "", notice: "Committed successfully.", syncing: false });
      await get().refresh();
    } catch (err) {
      set({
        syncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  checkoutBranch: async (branch, create = false) => {
    set({ error: null, notice: null, syncing: true });
    try {
      await runGitCheckout(branch, create);
      set({
        syncing: false,
        notice: create ? `Created and switched to '${branch}'.` : `Switched to '${branch}'.`,
      });
      await get().refresh();
    } catch (err) {
      set({
        syncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  pull: async () => {
    set({ error: null, notice: null, syncing: true });
    try {
      const out = await runGitPull();
      set({ syncing: false, notice: out.trim() || "Pull complete." });
      await get().refresh();
    } catch (err) {
      set({
        syncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  push: async () => {
    set({ error: null, notice: null, syncing: true });
    try {
      const out = await runGitPush();
      set({ syncing: false, notice: out.trim() || "Push complete." });
      await get().refresh();
    } catch (err) {
      set({
        syncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  fetch: async () => {
    set({ error: null, notice: null, syncing: true });
    try {
      await runGitFetch();
      set({ syncing: false, notice: "Fetched remote updates." });
      await get().refresh();
    } catch (err) {
      set({
        syncing: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  suggestCommitMessage: async () => {
    set({ generatingMessage: true, error: null });
    try {
      const msg = await generateAiCommitMessage();
      if (msg) {
        set({ commitMessage: msg, generatingMessage: false });
      } else {
        set({ generatingMessage: false });
      }
    } catch (err) {
      set({
        generatingMessage: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  reset: () =>
    set({
      status: null,
      branches: [],
      commits: [],
      commitMessage: "",
      loading: false,
      syncing: false,
      generatingMessage: false,
      error: null,
      notice: null,
    }),
}));
