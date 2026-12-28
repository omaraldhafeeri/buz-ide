// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as wsLib from "@/lib/workspace";
import * as previewLib from "@/lib/preview";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useGitStore } from "@/store/gitStore";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { useLspStore } from "@/store/lspStore";

describe("workspaceStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(useGitStore.getState(), "refresh").mockResolvedValue(undefined);
    vi.spyOn(useRepoIndexStore.getState(), "rebuildIndex").mockResolvedValue(null);
    vi.spyOn(useLspStore.getState(), "resetAll").mockResolvedValue(undefined);

    useWorkspaceStore.setState({
      rootPath: "/proj",
      fileTree: [],
      openTabs: [],
      activeTabId: null,
      splitDirection: "horizontal",
      activeGroup: "primary",
      secondaryTabIds: [],
      secondaryActiveTabId: null,
      error: null,
      showExplorer: true,
      activeSidebarView: "explorer",
      showTerminal: false,
      showAgentPanel: true,
      runMode: "file",
      cursor: { line: 1, col: 1, selectedText: "" },
      pendingAgentPrompt: null,
      contextFiles: [],
      recentFolders: [{ path: "/proj", name: "proj" }],
      newFilePaletteOpen: false,
      quickOpenOpen: false,
      pendingReveal: null,
      terminalOutputLines: [],
      terminalHasError: false,
      livePreviewOpen: false,
      livePreviewUrl: null,
      livePreviewPort: null,
      livePreviewReloadKey: 0,
      livePreviewMaximized: false,
    });
  });

  it("handles palettes, modals, sidebar views, toggles, terminal output, and agent prompts", () => {
    const s = useWorkspaceStore.getState();
    s.openNewFilePalette();
    expect(useWorkspaceStore.getState().newFilePaletteOpen).toBe(true);
    s.closeNewFilePalette();
    expect(useWorkspaceStore.getState().newFilePaletteOpen).toBe(false);

    s.openQuickOpen();
    expect(useWorkspaceStore.getState().quickOpenOpen).toBe(true);
    s.closeQuickOpen();
    expect(useWorkspaceStore.getState().quickOpenOpen).toBe(false);

    s.openSearchPanel();
    expect(useWorkspaceStore.getState().activeSidebarView).toBe("search");
    expect(useWorkspaceStore.getState().showExplorer).toBe(true);

    s.toggleExplorer();
    expect(useWorkspaceStore.getState().showExplorer).toBe(false);
    s.toggleTerminal();
    expect(useWorkspaceStore.getState().showTerminal).toBe(true);
    s.toggleAgentPanel();
    expect(useWorkspaceStore.getState().showAgentPanel).toBe(false);
    s.setRunMode("project");
    expect(useWorkspaceStore.getState().runMode).toBe("project");

    s.appendTerminalOutput("\x1b[31mTypeError: bad\x1b[0m\nworld\n");
    expect(useWorkspaceStore.getState().terminalOutputLines).toContain("world");
    expect(useWorkspaceStore.getState().terminalHasError).toBe(true);
    s.clearTerminalOutput();
    expect(useWorkspaceStore.getState().terminalOutputLines).toEqual([]);
    expect(useWorkspaceStore.getState().terminalHasError).toBe(false);

    s.clearRecentFolders();
    expect(useWorkspaceStore.getState().recentFolders).toEqual([]);

    s.askAgentFromTerminal("Error: boom");
    expect(useWorkspaceStore.getState().pendingAgentPrompt?.fileName).toBe("Terminal");
    expect(useWorkspaceStore.getState().showAgentPanel).toBe(true);
    s.clearPendingAgentPrompt();
    expect(useWorkspaceStore.getState().pendingAgentPrompt).toBeNull();

    s.newUntitledFile();
    const tabId = useWorkspaceStore.getState().activeTabId!;
    s.updateTabContent(tabId, "line1\nline2\nline3\n");
    s.setCursor(2, 3, "line2");
    s.askAgentAtCursor();
    expect(useWorkspaceStore.getState().pendingAgentPrompt?.selectedText).toBe("line2");
  });

  it("opens, edits, saves, reloads, pins, and closes tabs including Git Diff and Extension tabs", async () => {
    vi.spyOn(wsLib, "readWorkspaceFile").mockResolvedValue("print(1)\n");

    await useWorkspaceStore.getState().openFileAtLocation("/proj/main.py", 5, 2);
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(1);
    expect(useWorkspaceStore.getState().pendingReveal).toMatchObject({
      filePath: "/proj/main.py",
      line: 5,
      column: 2,
    });
    useWorkspaceStore.getState().clearPendingReveal();
    expect(useWorkspaceStore.getState().pendingReveal).toBeNull();

    useWorkspaceStore.getState().openGitDiffTab("main.py", false);
    useWorkspaceStore.getState().openExtensionTab("python", "Python", false, "settings");
    useWorkspaceStore.getState().setExtensionTabSection("ext:python", "details");
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(3);

    const pyTabId = useWorkspaceStore.getState().openTabs[0].id;
    useWorkspaceStore.getState().setActiveTab(pyTabId);
    useWorkspaceStore.getState().updateTabContent(pyTabId, "print(2)\n");
    expect(useWorkspaceStore.getState().openTabs[0].dirty).toBe(true);

    const writeSpy = vi.spyOn(wsLib, "writeWorkspaceFile").mockResolvedValue(undefined);
    await useWorkspaceStore.getState().saveActiveFile();
    expect(writeSpy).toHaveBeenCalledWith("/proj/main.py", "print(2)\n");
    expect(useWorkspaceStore.getState().openTabs[0].dirty).toBe(false);

    useWorkspaceStore.getState().updateTabContent(pyTabId, "print(3)\n");
    await useWorkspaceStore.getState().saveAllDirtyFiles();
    expect(useWorkspaceStore.getState().openTabs[0].dirty).toBe(false);

    useWorkspaceStore.getState().updateTabContent(pyTabId, "print(4)\n");
    await useWorkspaceStore.getState().autoSaveDirtyFiles();
    expect(useWorkspaceStore.getState().openTabs[0].dirty).toBe(false);

    vi.spyOn(wsLib, "readWorkspaceFile").mockResolvedValueOnce("print(99)\n");
    await useWorkspaceStore.getState().reloadOpenFilesFromDisk();
    expect(useWorkspaceStore.getState().openTabs[0].content).toBe("print(99)\n");

    useWorkspaceStore.getState().closeTabsToRight(pyTabId);
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(1);
    useWorkspaceStore.getState().newUntitledFile();
    useWorkspaceStore.getState().closeOtherTabs(pyTabId);
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(1);
    useWorkspaceStore.getState().closeAllTabs();
    expect(useWorkspaceStore.getState().openTabs).toHaveLength(0);
  });

  it("handles folder open/close, pickers, tree refresh, and file CRUD (create/rename/move/copy/delete/reveal)", async () => {
    vi.spyOn(wsLib, "listWorkspaceFiles").mockResolvedValue([
      { name: "main.py", path: "/proj/main.py", is_dir: false, children: [] },
    ]);
    await useWorkspaceStore.getState().openFolder("/proj");
    expect(useWorkspaceStore.getState().rootPath).toBe("/proj");
    expect(useWorkspaceStore.getState().fileTree).toHaveLength(1);

    vi.spyOn(wsLib, "pickFolderDialog").mockResolvedValueOnce("/proj2");
    await useWorkspaceStore.getState().openFolderPicker();
    expect(useWorkspaceStore.getState().rootPath).toBe("/proj2");

    vi.spyOn(wsLib, "pickFileDialog").mockResolvedValueOnce("/proj2/a.ts");
    vi.spyOn(wsLib, "readWorkspaceFile").mockResolvedValue("export const a = 1;");
    await useWorkspaceStore.getState().openFilePicker();
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path === "/proj2/a.ts")).toBe(true);

    vi.spyOn(wsLib, "writeWorkspaceFile").mockResolvedValue(undefined);
    await useWorkspaceStore.getState().createWorkspaceFile("new.ts");
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path?.endsWith("new.ts"))).toBe(true);

    await useWorkspaceStore.getState().createFileInDir("/proj2", "sub.ts");
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path?.endsWith("sub.ts"))).toBe(true);

    vi.spyOn(wsLib, "createWorkspaceFolder").mockResolvedValueOnce("/proj2/src");
    await useWorkspaceStore.getState().createFolderInDir("/proj2", "src");

    vi.spyOn(wsLib, "renameWorkspaceEntry").mockResolvedValueOnce("/proj2/renamed.ts");
    await useWorkspaceStore.getState().renameWorkspacePath("/proj2/sub.ts", "renamed.ts");
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path === "/proj2/renamed.ts")).toBe(true);

    vi.spyOn(wsLib, "renameWorkspaceEntry").mockResolvedValueOnce("/proj2/src/renamed.ts");
    await useWorkspaceStore.getState().moveWorkspacePath("/proj2/renamed.ts", "/proj2/src");
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path === "/proj2/src/renamed.ts")).toBe(true);

    vi.spyOn(wsLib, "copyWorkspaceEntry").mockResolvedValueOnce("/proj2/src/copy.ts");
    await useWorkspaceStore.getState().copyWorkspacePath("/proj2/a.ts", "/proj2/src");

    const revealSpy = vi.spyOn(wsLib, "revealInFileExplorer").mockResolvedValueOnce(undefined);
    await useWorkspaceStore.getState().revealWorkspacePath("/proj2/a.ts");
    expect(revealSpy).toHaveBeenCalledWith("/proj2/a.ts");

    vi.spyOn(wsLib, "deleteWorkspaceEntry").mockResolvedValueOnce(undefined);
    await useWorkspaceStore.getState().deleteWorkspacePath("/proj2/src/renamed.ts");
    expect(useWorkspaceStore.getState().openTabs.some((t) => t.path === "/proj2/src/renamed.ts")).toBe(false);

    useWorkspaceStore.getState().closeFolder();
    expect(useWorkspaceStore.getState().rootPath).toBeNull();
    expect(useWorkspaceStore.getState().openTabs).toEqual([]);
  });

  it("manages Live Preview server open, reload, maximize, URL update, and close", async () => {
    vi.spyOn(previewLib, "startLivePreviewServer").mockResolvedValueOnce({
      url: "http://127.0.0.1:4123/index.html",
      baseUrl: "http://127.0.0.1:4123",
      port: 4123,
    });
    await useWorkspaceStore.getState().openLivePreview("/proj/index.html");
    expect(useWorkspaceStore.getState().livePreviewOpen).toBe(true);
    expect(useWorkspaceStore.getState().livePreviewPort).toBe(4123);

    useWorkspaceStore.getState().setLivePreviewUrl("http://127.0.0.1:4123/about.html");
    expect(useWorkspaceStore.getState().livePreviewUrl).toContain("about.html");

    const beforeKey = useWorkspaceStore.getState().livePreviewReloadKey;
    useWorkspaceStore.getState().reloadLivePreview();
    expect(useWorkspaceStore.getState().livePreviewReloadKey).toBe(beforeKey + 1);

    useWorkspaceStore.getState().setLivePreviewMaximized(true);
    expect(useWorkspaceStore.getState().livePreviewMaximized).toBe(true);

    vi.spyOn(previewLib, "stopLivePreviewServer").mockResolvedValueOnce(undefined);
    await useWorkspaceStore.getState().closeLivePreview();
    expect(useWorkspaceStore.getState().livePreviewOpen).toBe(false);

    useWorkspaceStore.getState().clearError();
    expect(useWorkspaceStore.getState().error).toBeNull();
  });
});
