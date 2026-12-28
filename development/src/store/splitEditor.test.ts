import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceStore, type OpenTab } from "./workspaceStore";

vi.mock("../lib/workspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/workspace")>();
  return {
    ...actual,
  listWorkspaceFiles: vi.fn(async () => []),
  readWorkspaceFile: vi.fn(async (path: string) => `// content of ${path}`),
  writeWorkspaceFile: vi.fn(async () => {}),
  createWorkspaceFile: vi.fn(async () => {}),
  createWorkspaceFolder: vi.fn(async () => {}),
  renameWorkspaceEntry: vi.fn(async () => {}),
  deleteWorkspaceEntry: vi.fn(async () => {}),
  copyWorkspaceEntry: vi.fn(async () => {}),
  revealInFileExplorer: vi.fn(async () => {}),
  pickWorkspaceFolder: vi.fn(async () => null),
  pickOpenFileDialog: vi.fn(async () => null),
  pickSaveFileDialog: vi.fn(async () => null),
  startLivePreviewServer: vi.fn(async () => ({ port: 0, url: "" })),
  stopLivePreviewServer: vi.fn(async () => {}),
  };

  it("rolls back split cleanly if openFileToSide fails to read the file", async () => {
    const wsLib = await import("../lib/workspace");
    vi.mocked(wsLib.readWorkspaceFile).mockRejectedValueOnce(new Error("Permission denied"));
    await useWorkspaceStore.getState().openFileToSide("/repo/broken.bin");

    const s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("none");
    expect(s.activeGroup).toBe("primary");
    expect(s.secondaryTabIds).toEqual([]);
  });
});

vi.mock("../lib/lsp", () => ({
  lspDidOpen: vi.fn(async () => null),
  lspDidChange: vi.fn(async () => {}),
  lspDidSave: vi.fn(async () => {}),
  lspDidClose: vi.fn(async () => {}),
}));

function makeTab(id: string, name: string, content = ""): OpenTab {
  return {
    id,
    kind: "file",
    path: id,
    name,
    content,
    dirty: false,
  };
}

function resetStore(tabs: OpenTab[] = [], activeId: string | null = null) {
  const ids = tabs.map((t) => t.id);
  useWorkspaceStore.setState({
    rootPath: "/repo",
    rootName: "repo",
    openTabs: tabs,
    activeTabId: activeId ?? ids[0] ?? null,
    splitDirection: "none",
    activeGroup: "primary",
    primaryTabIds: ids,
    secondaryTabIds: [],
    primaryActiveTabId: activeId ?? ids[0] ?? null,
    secondaryActiveTabId: null,
  });
}

describe("Split Code Editor (workspaceStore)", () => {
  beforeEach(() => {
    resetStore([
      makeTab("/repo/a.ts", "a.ts", "const a = 1;"),
      makeTab("/repo/b.ts", "b.ts", "const b = 2;"),
    ], "/repo/a.ts");
  });

  it("splits active tab horizontally and focuses the secondary pane", () => {
    useWorkspaceStore.getState().splitEditor("horizontal");
    const s = useWorkspaceStore.getState();

    expect(s.splitDirection).toBe("horizontal");
    expect(s.activeGroup).toBe("secondary");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts", "/repo/b.ts"]);
    expect(s.secondaryTabIds).toEqual(["/repo/a.ts"]);
    expect(s.primaryActiveTabId).toBe("/repo/a.ts");
    expect(s.secondaryActiveTabId).toBe("/repo/a.ts");
    expect(s.activeTabId).toBe("/repo/a.ts");
  });

  it("toggles between horizontal and vertical split directions", () => {
    const store = useWorkspaceStore.getState();
    store.splitEditor("horizontal");
    expect(useWorkspaceStore.getState().splitDirection).toBe("horizontal");

    useWorkspaceStore.getState().toggleSplitDirection();
    expect(useWorkspaceStore.getState().splitDirection).toBe("vertical");

    useWorkspaceStore.getState().toggleSplitDirection();
    expect(useWorkspaceStore.getState().splitDirection).toBe("horizontal");
  });

  it("shares a single document buffer when the same file is open in both panes", () => {
    useWorkspaceStore.getState().splitEditor("horizontal");
    useWorkspaceStore.getState().updateTabContent("/repo/a.ts", "const a = 42;");

    const s = useWorkspaceStore.getState();
    const tab = s.openTabs.find((t) => t.id === "/repo/a.ts");
    expect(tab?.content).toBe("const a = 42;");
    expect(tab?.dirty).toBe(true);
    expect(s.primaryTabIds).toContain("/repo/a.ts");
    expect(s.secondaryTabIds).toContain("/repo/a.ts");
  });

  it("switches focus cleanly between primary (Ctrl+1) and secondary (Ctrl+2) groups", () => {
    useWorkspaceStore.getState().splitEditor("horizontal", "/repo/b.ts");
    // Primary has a.ts active, secondary has b.ts active
    expect(useWorkspaceStore.getState().activeGroup).toBe("secondary");
    expect(useWorkspaceStore.getState().activeTabId).toBe("/repo/b.ts");

    useWorkspaceStore.getState().focusGroup("primary");
    expect(useWorkspaceStore.getState().activeGroup).toBe("primary");
    expect(useWorkspaceStore.getState().activeTabId).toBe("/repo/a.ts");

    useWorkspaceStore.getState().focusGroup("secondary");
    expect(useWorkspaceStore.getState().activeGroup).toBe("secondary");
    expect(useWorkspaceStore.getState().activeTabId).toBe("/repo/b.ts");
  });

  it("closing a duplicated tab in secondary removes it only from secondary and auto-collapses when empty", () => {
    useWorkspaceStore.getState().splitEditor("horizontal", "/repo/a.ts");
    useWorkspaceStore.getState().closeTabInGroup("/repo/a.ts", "secondary");

    const s = useWorkspaceStore.getState();
    // Tab still exists in openTabs & primary pane!
    expect(s.openTabs.some((t) => t.id === "/repo/a.ts")).toBe(true);
    expect(s.primaryTabIds).toContain("/repo/a.ts");
    expect(s.splitDirection).toBe("none");
    expect(s.activeGroup).toBe("primary");
  });

  it("promotes secondary tabs to primary and collapses split when primary empties", () => {
    resetStore([makeTab("/repo/a.ts", "a.ts")], "/repo/a.ts");
    useWorkspaceStore.getState().splitEditor("horizontal", "/repo/a.ts");
    useWorkspaceStore.getState().closeTabInGroup("/repo/a.ts", "primary");

    const s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("none");
    expect(s.activeGroup).toBe("primary");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts"]);
    expect(s.secondaryTabIds).toEqual([]);
    expect(s.openTabs.length).toBe(1);
  });

  it("moves a tab to the other group and merges all tabs cleanly on closeSplitGroup", () => {
    useWorkspaceStore.getState().moveTabToOtherGroup("/repo/b.ts", "primary");
    let s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("horizontal");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts"]);
    expect(s.secondaryTabIds).toEqual(["/repo/b.ts"]);
    expect(s.activeGroup).toBe("secondary");

    useWorkspaceStore.getState().closeSplitGroup();
    s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("none");
    expect(s.activeGroup).toBe("primary");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts", "/repo/b.ts"]);
    expect(s.secondaryTabIds).toEqual([]);
    expect(s.openTabs.length).toBe(2);
  });

  it("opens a file to the side (Alt+Click / Open to the Side) without disturbing primary", async () => {
    await useWorkspaceStore.getState().openFileToSide("/repo/c.ts");
    const s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("horizontal");
    expect(s.activeGroup).toBe("secondary");
    expect(s.secondaryTabIds).toEqual(["/repo/c.ts"]);
    expect(s.secondaryActiveTabId).toBe("/repo/c.ts");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts", "/repo/b.ts"]);
  });

  it("supports code file in primary pane and GitDiffTab side-by-side in secondary pane", () => {
    useWorkspaceStore.getState().splitEditor("horizontal", "/repo/b.ts");
    useWorkspaceStore.getState().openGitDiffTab("a.ts", false);

    const s = useWorkspaceStore.getState();
    expect(s.activeGroup).toBe("secondary");
    expect(s.secondaryActiveTabId).toBe("git-diff:unstaged:a.ts");
    expect(s.primaryActiveTabId).toBe("/repo/a.ts");
  });

  it("remaps primaryTabIds and secondaryTabIds when renaming or deleting a file while split", async () => {
    useWorkspaceStore.getState().moveTabToOtherGroup("/repo/b.ts", "primary");
    await useWorkspaceStore.getState().renameWorkspacePath("/repo/b.ts", "renamed.ts");

    let s = useWorkspaceStore.getState();
    expect(s.secondaryTabIds).toEqual(["/repo/renamed.ts"]);
    expect(s.secondaryActiveTabId).toBe("/repo/renamed.ts");
    expect(s.activeTabId).toBe("/repo/renamed.ts");

    // Deleting the sole file in secondary should auto-collapse the split cleanly
    await useWorkspaceStore.getState().deleteWorkspacePath("/repo/renamed.ts");
    s = useWorkspaceStore.getState();
    expect(s.splitDirection).toBe("none");
    expect(s.activeGroup).toBe("primary");
    expect(s.primaryTabIds).toEqual(["/repo/a.ts"]);
    expect(s.secondaryTabIds).toEqual([]);
  });
});
