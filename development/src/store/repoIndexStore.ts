import { create } from "zustand";
import {
  ipcBuildRepoIndex,
  ipcQuerySmartContext,
  type PreviewSourceFile,
  type RepoIndexStats,
  type SmartContextResult,
} from "@/lib/repoIndex";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { isTauriRuntime } from "@/lib/config";

export type RepoIndexStatus = "idle" | "indexing" | "ready" | "error";

const PREVIEW_SAMPLE_FILES: PreviewSourceFile[] = [
  {
    path: "src/main.py",
    content: [
      "from src.utils import greet_user, compute_sum",
      "",
      "def run_app():",
      "    print(greet_user('Omar'))",
      "    print(compute_sum(10, 25))",
    ].join("\n"),
  },
  {
    path: "src/utils.py",
    content: [
      "def greet_user(name: str) -> str:",
      "    return f'Hello, {name}!'",
      "",
      "def compute_sum(a: int, b: int) -> int:",
      "    return a + b",
    ].join("\n"),
  },
];

function collectPreviewFilesFromWorkspace(): PreviewSourceFile[] {
  const ws = useWorkspaceStore.getState();
  const byPath = new Map<string, PreviewSourceFile>();
  for (const sample of PREVIEW_SAMPLE_FILES) {
    byPath.set(sample.path, sample);
  }
  for (const tab of ws.openTabs) {
    if (tab.kind === "extension" || !tab.path) continue;
    const rel = tab.path.replace(/^\/demo-project\//i, "").replace(/\\/g, "/");
    byPath.set(rel, { path: rel, content: tab.content });
  }
  return Array.from(byPath.values());
}

interface RepoIndexStoreState {
  status: RepoIndexStatus;
  enabled: boolean;
  tokenBudget: number;
  stats: RepoIndexStats | null;
  lastQuery: string;
  lastContext: SmartContextResult | null;
  inspectorOpen: boolean;
  error: string | null;

  setEnabled: (enabled: boolean) => void;
  setTokenBudget: (budget: number) => void;
  setInspectorOpen: (open: boolean) => void;
  rebuildIndex: () => Promise<RepoIndexStats | null>;
  queryContext: (
    query: string,
    activeFile?: string | null,
    openFiles?: string[]
  ) => Promise<SmartContextResult | null>;
  reset: () => void;
}

export const useRepoIndexStore = create<RepoIndexStoreState>((set, get) => ({
  status: "idle",
  enabled: true,
  tokenBudget: 1200,
  stats: null,
  lastQuery: "",
  lastContext: null,
  inspectorOpen: false,
  error: null,

  setEnabled: (enabled) => set({ enabled }),
  setTokenBudget: (tokenBudget) => set({ tokenBudget }),
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),

  rebuildIndex: async () => {
    const rootPath = useWorkspaceStore.getState().rootPath;
    if (!rootPath) return null;
    set({ status: "indexing", error: null });
    try {
      const previewFiles = isTauriRuntime() ? [] : collectPreviewFilesFromWorkspace();
      const stats = await ipcBuildRepoIndex(rootPath, previewFiles);
      set({ status: "ready", stats, error: null });
      return stats;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ status: "error", error: msg });
      return null;
    }
  },

  queryContext: async (query, activeFile = null, openFiles = []) => {
    const rootPath = useWorkspaceStore.getState().rootPath;
    if (!rootPath) return null;
    const { tokenBudget } = get();
    try {
      const previewFiles = isTauriRuntime() ? [] : collectPreviewFilesFromWorkspace();
      const result = await ipcQuerySmartContext(rootPath, {
        query,
        activeFile,
        openFiles,
        tokenBudget,
        previewFiles,
      });
      set((state) => ({
        status: "ready",
        lastQuery: query,
        lastContext: result,
        stats: state.stats ?? {
          totalFiles: result.totalIndexedFiles,
          totalSymbols: result.totalIndexedSymbols,
          totalEdges: result.totalEdges,
          languages: {},
          indexedAtMs: Date.now(),
          durationMs: 1,
          cacheHits: 0,
          topFiles: result.rankedFiles.slice(0, 8),
        },
        error: null,
      }));
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ error: msg });
      return null;
    }
  },

  reset: () =>
    set({
      status: "idle",
      stats: null,
      lastQuery: "",
      lastContext: null,
      error: null,
    }),
}));
