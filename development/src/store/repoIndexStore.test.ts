import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RepoIndexStats, SmartContextResult } from "@/lib/repoIndex";

const { ipcBuildRepoIndexMock, ipcQuerySmartContextMock, isTauriRuntimeMock } = vi.hoisted(() => ({
  ipcBuildRepoIndexMock: vi.fn(),
  ipcQuerySmartContextMock: vi.fn(),
  isTauriRuntimeMock: vi.fn(() => false),
}));

vi.mock("@/lib/repoIndex", () => ({
  ipcBuildRepoIndex: ipcBuildRepoIndexMock,
  ipcQuerySmartContext: ipcQuerySmartContextMock,
}));

vi.mock("@/lib/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config")>("@/lib/config");
  return {
    ...actual,
    isTauriRuntime: isTauriRuntimeMock,
  };
});

import { useRepoIndexStore } from "@/store/repoIndexStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

const mockStats: RepoIndexStats = {
  totalFiles: 12,
  totalSymbols: 48,
  totalEdges: 19,
  languages: { typescript: 10, python: 2 },
  indexedAtMs: 1700000000000,
  durationMs: 25,
  cacheHits: 4,
  topFiles: [],
};

const mockContext: SmartContextResult = {
  repoMapText: "## Repo Map\nsrc/utils.py",
  totalIndexedFiles: 2,
  totalIndexedSymbols: 4,
  totalEdges: 1,
  estimatedTokens: 120,
  tokenBudget: 1200,
  rankedFiles: [
    {
      path: "src/utils.py",
      language: "python",
      score: 0.95,
      pageRank: 0.5,
      queryScore: 0.9,
      symbolCount: 1,
      topSymbols: ["compute_sum"],
      reason: "symbol match",
    },
  ],
};

describe("repoIndexStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauriRuntimeMock.mockReturnValue(false);
    useRepoIndexStore.getState().reset();
    useRepoIndexStore.setState({ enabled: true, tokenBudget: 1200, inspectorOpen: false });
    useWorkspaceStore.setState({ rootPath: "/demo-project", openTabs: [] });
  });

  it("updates simple setters and resets cleanly", () => {
    const store = useRepoIndexStore.getState();
    store.setEnabled(false);
    store.setTokenBudget(2400);
    store.setInspectorOpen(true);

    expect(useRepoIndexStore.getState().enabled).toBe(false);
    expect(useRepoIndexStore.getState().tokenBudget).toBe(2400);
    expect(useRepoIndexStore.getState().inspectorOpen).toBe(true);

    store.reset();
    expect(useRepoIndexStore.getState().status).toBe("idle");
    expect(useRepoIndexStore.getState().stats).toBeNull();
    expect(useRepoIndexStore.getState().lastQuery).toBe("");
  });

  it("returns null for rebuildIndex and queryContext when rootPath is null", async () => {
    useWorkspaceStore.setState({ rootPath: null });
    expect(await useRepoIndexStore.getState().rebuildIndex()).toBeNull();
    expect(await useRepoIndexStore.getState().queryContext("foo")).toBeNull();
    expect(ipcBuildRepoIndexMock).not.toHaveBeenCalled();
    expect(ipcQuerySmartContextMock).not.toHaveBeenCalled();
  });

  it("rebuilds index with preview files in browser mode and empty preview files in Tauri mode", async () => {
    useWorkspaceStore.setState({
      rootPath: "/demo-project",
      openTabs: [
        {
          id: "t1",
          kind: "file",
          path: "/demo-project/src/extra.ts",
          name: "extra.ts",
          content: "export const x = 1;",
          dirty: false,
        },
        {
          id: "ext-1",
          kind: "extension",
          path: "",
          name: "Python",
          content: "",
          dirty: false,
          extensionId: "python",
        },
      ],
    });

    ipcBuildRepoIndexMock.mockResolvedValueOnce(mockStats);
    const stats = await useRepoIndexStore.getState().rebuildIndex();
    expect(stats).toEqual(mockStats);
    expect(useRepoIndexStore.getState().status).toBe("ready");
    // Should include PREVIEW_SAMPLE_FILES + extra.ts (not extension tab)
    const previewArg = ipcBuildRepoIndexMock.mock.calls[0][1];
    expect(previewArg.some((f: { path: string }) => f.path === "src/extra.ts")).toBe(true);
    expect(previewArg.some((f: { path: string }) => f.path === "src/main.py")).toBe(true);

    // Tauri mode sends empty previewFiles
    isTauriRuntimeMock.mockReturnValue(true);
    ipcBuildRepoIndexMock.mockResolvedValueOnce(mockStats);
    await useRepoIndexStore.getState().rebuildIndex();
    expect(ipcBuildRepoIndexMock.mock.calls[1][1]).toEqual([]);
  });

  it("handles rebuildIndex and queryContext errors gracefully", async () => {
    ipcBuildRepoIndexMock.mockRejectedValueOnce(new Error("index failed"));
    expect(await useRepoIndexStore.getState().rebuildIndex()).toBeNull();
    expect(useRepoIndexStore.getState().status).toBe("error");
    expect(useRepoIndexStore.getState().error).toBe("index failed");

    ipcBuildRepoIndexMock.mockRejectedValueOnce("raw index err");
    await useRepoIndexStore.getState().rebuildIndex();
    expect(useRepoIndexStore.getState().error).toBe("raw index err");

    ipcQuerySmartContextMock.mockRejectedValueOnce(new Error("query failed"));
    expect(await useRepoIndexStore.getState().queryContext("abc")).toBeNull();
    expect(useRepoIndexStore.getState().error).toBe("query failed");

    ipcQuerySmartContextMock.mockRejectedValueOnce("raw query err");
    await useRepoIndexStore.getState().queryContext("abc");
    expect(useRepoIndexStore.getState().error).toBe("raw query err");
  });

  it("queries smart context and populates synthetic stats when stats are null", async () => {
    ipcQuerySmartContextMock.mockResolvedValueOnce(mockContext);
    const res = await useRepoIndexStore.getState().queryContext("compute_sum", "src/utils.py", ["src/utils.py"]);
    expect(res).toEqual(mockContext);
    const state = useRepoIndexStore.getState();
    expect(state.status).toBe("ready");
    expect(state.lastQuery).toBe("compute_sum");
    expect(state.lastContext).toEqual(mockContext);
    expect(state.stats?.totalFiles).toBe(2);
    expect(state.stats?.totalSymbols).toBe(4);
  });
});
