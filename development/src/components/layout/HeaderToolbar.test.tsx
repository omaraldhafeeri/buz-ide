// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HeaderToolbar } from "./HeaderToolbar";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { useMcpStore } from "@/store/mcpStore";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { useDapStore } from "@/store/dapStore";
import { useUpdaterStore } from "@/store/updaterStore";
import { useOnboardingStore } from "@/store/onboardingStore";
import { useTerminalStore } from "@/store/terminalStore";
import * as terminalLib from "@/lib/terminal";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

vi.mock("@/lib/terminal", () => ({
  runTarget: vi.fn().mockResolvedValue(undefined),
  stopRun: vi.fn().mockResolvedValue(undefined),
}));

function renderHeader() {
  return render(
    <TooltipProvider>
      <HeaderToolbar />
    </TooltipProvider>
  );
}

describe("HeaderToolbar component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({
      rootPath: null,
      openTabs: [],
      activeTabId: null,
      recentFolders: [],
      showExplorer: true,
      showTerminal: false,
      showAgentPanel: true,
      livePreviewOpen: false,
      runMode: "file",
      splitDirection: "none",
      error: null,
    });
    useConfigStore.setState({ settingsOpen: false, settingsSection: "ai", configPath: "/workspace/config.json" });
    useMcpStore.setState({ servers: [] });
    useRepoIndexStore.setState({
      status: "idle",
      stats: null,
      enabled: true,
      inspectorOpen: false,
      rebuildIndex: vi.fn().mockResolvedValue(undefined),
    });
    useDapStore.setState({
      status: "idle",
      startDebugging: vi.fn().mockResolvedValue(undefined),
    });
    useUpdaterStore.setState({
      status: "idle",
      checkManually: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders single-line Buz IDE brand and responsive container classes", () => {
    const { container } = renderHeader();
    const header = container.querySelector("header");
    expect(header?.className).toContain("buz-header-container");
    expect(header?.className).toContain("overflow-hidden");

    const brand = screen.getByText("Buz IDE");
    expect(brand.className).toContain("whitespace-nowrap");
    expect(brand.className).toContain("shrink-0");
  });

  it("hides Run/Debug controls in empty state and shows them when a file tab is open", () => {
    const { rerender } = renderHeader();
    expect(screen.queryByTestId("header-debug-btn")).toBeNull();

    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [
        {
          id: "tab-1",
          name: "Main.java",
          path: "/workspace/demo/Main.java",
          content: "class Main {}",
          dirty: false,
        } as never,
      ],
      activeTabId: "tab-1",
    });
    rerender(
      <TooltipProvider>
        <HeaderToolbar />
      </TooltipProvider>
    );
    expect(screen.getByTestId("header-debug-btn")).toBeTruthy();
    expect(screen.getByTestId("header-smart-context-btn")).toBeTruthy();
  });

  it("displays connected MCP tool count and opens Settings on the mcp section", () => {
    useMcpStore.setState({
      servers: [
        { id: "fs", name: "FS", command: "npx", args: [], connected: true, toolCount: 5, tools: [] } as never,
        { id: "gh", name: "GH", command: "npx", args: [], connected: false, toolCount: 9, tools: [] } as never,
      ],
    });
    renderHeader();
    const mcpBtn = screen.getByTestId("header-mcp-btn");
    expect(mcpBtn.textContent).toContain("MCP · 5t");

    fireEvent.click(mcpBtn);
    expect(useConfigStore.getState().settingsOpen).toBe(true);
    expect(useConfigStore.getState().settingsSection).toBe("mcp");
  });

  it("shows indexed file count on Repo Map button and opens Smart Context inspector", () => {
    useWorkspaceStore.setState({ rootPath: "/workspace/demo" });
    useRepoIndexStore.setState({
      status: "ready",
      stats: { totalFiles: 12, totalSymbols: 48, indexedAt: Date.now() } as never,
      enabled: true,
      inspectorOpen: false,
      rebuildIndex: vi.fn().mockResolvedValue(undefined),
    });
    renderHeader();
    const btn = screen.getByTestId("header-smart-context-btn");
    expect(btn.textContent).toContain("Repo Map · 12f");
    fireEvent.click(btn);
    expect(useRepoIndexStore.getState().inspectorOpen).toBe(true);
  });

  it("runs dirty code files (saving first), opens Live Preview for HTML files, and handles Stop/Debug", async () => {
    const saveActiveFile = vi.fn().mockResolvedValue(undefined);
    const openLivePreview = vi.fn().mockResolvedValue(undefined);
    const startDebugging = vi.fn().mockResolvedValue(undefined);
    const selectSidebarView = vi.fn();

    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      showTerminal: true,
      openTabs: [
        {
          id: "tab-py",
          name: "app.py",
          path: "/workspace/demo/app.py",
          content: "print(1)",
          dirty: true,
        } as never,
      ],
      activeTabId: "tab-py",
      saveActiveFile,
      openLivePreview,
      selectSidebarView,
    });
    useDapStore.setState({ startDebugging });

    const { rerender } = renderHeader();

    // Run dirty python file
    fireEvent.click(screen.getByRole("button", { name: /Run/i }));
    await waitFor(() => {
      expect(saveActiveFile).toHaveBeenCalledTimes(1);
      expect(terminalLib.runTarget).toHaveBeenCalledWith("file", "/workspace/demo/app.py");
    });

    // Debug button switches sidebar to debug and launches DAP
    fireEvent.click(screen.getByTestId("header-debug-btn"));
    await waitFor(() => {
      expect(selectSidebarView).toHaveBeenCalledWith("debug");
      expect(startDebugging).toHaveBeenCalledWith({
        programPath: "/workspace/demo/app.py",
        sourceContent: "print(1)",
      });
    });

    // Stop button calls stopRun and surfaces errors into workspaceStore
    vi.mocked(terminalLib.stopRun).mockRejectedValueOnce(new Error("stop failed"));
    const headerButtons = screen.getAllByRole("button");
    // The Stop button is right after header-debug-btn inside ButtonGroup
    const debugIdx = headerButtons.findIndex((b) => b.getAttribute("data-testid") === "header-debug-btn");
    fireEvent.click(headerButtons[debugIdx + 1]);
    await waitFor(() => {
      expect(terminalLib.stopRun).toHaveBeenCalledTimes(1);
      expect(useWorkspaceStore.getState().error).toBe("stop failed");
    });

    // Switch to HTML file -> Run opens Live Preview instead of terminal
    useWorkspaceStore.setState({
      openTabs: [
        {
          id: "tab-html",
          name: "index.html",
          path: "/workspace/demo/index.html",
          content: "<h1>Hi</h1>",
          dirty: false,
        } as never,
      ],
      activeTabId: "tab-html",
    });
    rerender(
      <TooltipProvider>
        <HeaderToolbar />
      </TooltipProvider>
    );
    fireEvent.click(screen.getByRole("button", { name: /Run/i }));
    await waitFor(() => {
      expect(openLivePreview).toHaveBeenCalledWith("/workspace/demo/index.html");
    });
  });

  it("toggles terminal, explorer, and agent panels from toolbar icon buttons", () => {
    const toggleTerminal = vi.fn();
    const toggleExplorer = vi.fn();
    const toggleAgentPanel = vi.fn();
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      toggleTerminal,
      toggleExplorer,
      toggleAgentPanel,
    });

    renderHeader();
    const buttons = screen.getAllByRole("button");
    const debugIdx = buttons.findIndex((b) => b.getAttribute("data-testid") === "header-debug-btn");
    // After debug: [stop, dropdown, toggleTerminal, toggleExplorer, toggleAgentPanel]
    fireEvent.click(buttons[debugIdx + 3]);
    fireEvent.click(buttons[debugIdx + 4]);
    fireEvent.click(buttons[debugIdx + 5]);

    expect(toggleTerminal).toHaveBeenCalledTimes(1);
    expect(toggleExplorer).toHaveBeenCalledTimes(1);
    expect(toggleAgentPanel).toHaveBeenCalledTimes(1);
  });

  it("executes File, Edit, View, Terminal, and Help menubar actions", async () => {
    const openNewFilePalette = vi.fn();
    const openQuickOpen = vi.fn();
    const openFilePicker = vi.fn().mockResolvedValue(undefined);
    const openFolderPicker = vi.fn().mockResolvedValue(undefined);
    const saveActiveFile = vi.fn().mockResolvedValue(undefined);
    const saveAllDirtyFiles = vi.fn().mockResolvedValue(undefined);
    const openFile = vi.fn().mockResolvedValue(undefined);
    const closeFolder = vi.fn();
    const openSearchPanel = vi.fn();
    const splitEditor = vi.fn();
    const toggleSplitDirection = vi.fn();
    const closeSplitGroup = vi.fn();
    const openLivePreview = vi.fn().mockResolvedValue(undefined);
    const toggleTerminal = vi.fn();

    const initConfig = vi.fn().mockResolvedValue(undefined);
    const openSettings = vi.fn();
    const zoomEditorIn = vi.fn();
    const zoomEditorOut = vi.fn();
    const resetEditorZoom = vi.fn();
    const zoomUiIn = vi.fn().mockResolvedValue(undefined);
    const zoomUiOut = vi.fn().mockResolvedValue(undefined);
    const resetUiZoom = vi.fn().mockResolvedValue(undefined);
    const checkManually = vi.fn().mockResolvedValue(undefined);
    const openWizard = vi.fn();
    const createTab = vi.fn();

    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [
        {
          id: "tab-1",
          name: "main.ts",
          path: "/workspace/demo/main.ts",
          content: "const x = 1;",
          dirty: true,
        } as never,
      ],
      activeTabId: "tab-1",
      splitDirection: "horizontal",
      showTerminal: false,
      livePreviewOpen: false,
      openNewFilePalette,
      openQuickOpen,
      openFilePicker,
      openFolderPicker,
      saveActiveFile,
      saveAllDirtyFiles,
      openFile,
      closeFolder,
      openSearchPanel,
      splitEditor,
      toggleSplitDirection,
      closeSplitGroup,
      openLivePreview,
      toggleTerminal,
    });
    useConfigStore.setState({
      configPath: "/workspace/config.json",
      initConfig,
      openSettings,
      zoomEditorIn,
      zoomEditorOut,
      resetEditorZoom,
      zoomUiIn,
      zoomUiOut,
      resetUiZoom,
    });
    useUpdaterStore.setState({ status: "idle", checkManually });
    useOnboardingStore.setState({ openWizard });
    useTerminalStore.setState({ createTab });

    const editorCmds: string[] = [];
    const listener = (e: Event) => editorCmds.push((e as CustomEvent).detail?.command);
    window.addEventListener("buz:editor-command", listener);

    renderHeader();

    const openMenuAndClick = async (menuName: string, itemRegex: RegExp) => {
      const trigger = screen.getByRole("menuitem", { name: menuName });
      fireEvent.keyDown(trigger, { key: "Enter" });
      const item = await screen.findByRole("menuitem", { name: itemRegex });
      fireEvent.click(item);
    };

    // File menu actions
    await openMenuAndClick("File", /New File/i);
    expect(openNewFilePalette).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Quick Open/i);
    expect(openQuickOpen).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Open File/i);
    expect(openFilePicker).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Open Folder/i);
    expect(openFolderPicker).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /^Save\s+Ctrl\+S/i);
    expect(saveActiveFile).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Save All/i);
    expect(saveAllDirtyFiles).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Settings/i);
    expect(openSettings).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Open config\.json/i);
    expect(openFile).toHaveBeenCalledWith("/workspace/config.json");
    await openMenuAndClick("File", /Reload config\.json/i);
    expect(initConfig).toHaveBeenCalledTimes(1);
    await openMenuAndClick("File", /Close Folder/i);
    expect(closeFolder).toHaveBeenCalledTimes(1);

    // Edit menu actions
    for (const [regex, cmd] of [
      [/Undo/i, "undo"],
      [/Redo/i, "redo"],
      [/Cut/i, "cut"],
      [/Copy/i, "copy"],
      [/Paste/i, "paste"],
      [/Select All/i, "selectAll"],
      [/Find in File\s+Ctrl\+F/i, "find"],
    ] as const) {
      await openMenuAndClick("Edit", regex);
      expect(editorCmds).toContain(cmd);
    }
    await openMenuAndClick("Edit", /Find in Files/i);
    expect(openSearchPanel).toHaveBeenCalledTimes(1);

    // View menu actions
    await openMenuAndClick("View", /Open Live Preview/i);
    expect(openLivePreview).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Split Editor Right/i);
    expect(splitEditor).toHaveBeenCalledWith("horizontal");
    await openMenuAndClick("View", /Split Editor Down/i);
    expect(splitEditor).toHaveBeenCalledWith("vertical");
    await openMenuAndClick("View", /Switch to Top\/Bottom Split/i);
    expect(toggleSplitDirection).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Close Split Editor/i);
    expect(closeSplitGroup).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Zoom In Code/i);
    expect(zoomEditorIn).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Zoom Out Code/i);
    expect(zoomEditorOut).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Reset Code Zoom/i);
    expect(resetEditorZoom).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Zoom In Interface/i);
    expect(zoomUiIn).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Zoom Out Interface/i);
    expect(zoomUiOut).toHaveBeenCalledTimes(1);
    await openMenuAndClick("View", /Reset Interface Zoom/i);
    expect(resetUiZoom).toHaveBeenCalledTimes(1);

    // Terminal & Help menu actions
    await openMenuAndClick("Terminal", /New Terminal Tab/i);
    expect(toggleTerminal).toHaveBeenCalledTimes(1);
    expect(createTab).toHaveBeenCalledTimes(1);

    await openMenuAndClick("Help", /Setup Wizard/i);
    expect(openWizard).toHaveBeenCalledWith(1);
    await openMenuAndClick("Help", /Check for Updates/i);
    expect(checkManually).toHaveBeenCalledTimes(1);

    window.removeEventListener("buz:editor-command", listener);
  });
});
