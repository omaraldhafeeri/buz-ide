import {
  Bug,
  Play,
  Square,
  Terminal,
  ChevronDown,
  PanelLeft,
  PanelRight,
} from "lucide-react";
import {
  Menubar,
  MenubarContent,
  MenubarItem,
  MenubarMenu,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
} from "@/components/ui/menubar";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dispatchEditorCommand } from "@/components/editor/CodeMirrorView";
import { runTarget, stopRun } from "@/lib/terminal";
import { isHtmlFilePath } from "@/lib/preview";
import { useConfigStore } from "@/store/configStore";
import { useMcpStore } from "@/store/mcpStore";
import { useDapStore } from "@/store/dapStore";
import { useUpdaterStore } from "@/store/updaterStore";
import { useOnboardingStore } from "@/store/onboardingStore";
import { useTerminalStore } from "@/store/terminalStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useEffect } from "react";
import { GitFork, Plug } from "lucide-react";
import { PluginToolbarSlot } from "@/components/extensions/PluginContributionSlots";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { SmartContextModal } from "@/components/workspace/SmartContextModal";

export function HeaderToolbar() {
  const { config, configPath, initConfig, openSettings, zoomEditorIn, zoomEditorOut, resetEditorZoom, zoomUiIn, zoomUiOut, resetUiZoom } = useConfigStore();
  const { status: updateStatus, checkManually } = useUpdaterStore();
  const mcpServers = useMcpStore((st) => st.servers);
  const mcpToolCount = mcpServers.reduce((acc, srv) => acc + (srv.connected ? srv.toolCount : 0), 0);
  const {
    rootPath,
    openTabs,
    activeTabId,
    recentFolders,
    showExplorer,
    showTerminal,
    showAgentPanel,
    livePreviewOpen,
    runMode,
    openNewFilePalette,
    openQuickOpen,
    openSearchPanel,
    openFilePicker,
    openFolder,
    openFolderPicker,
    openFile,
    saveActiveFile,
    saveAllDirtyFiles,
    clearRecentFolders,
    closeFolder,
    toggleExplorer,
    toggleTerminal,
    toggleAgentPanel,
    openLivePreview,
    closeLivePreview,
    setRunMode,
    splitDirection,
    splitEditor,
    toggleSplitDirection,
    closeSplitGroup,
  } = useWorkspaceStore();

  const hasWorkspace = Boolean(rootPath || openTabs.length > 0);
  const repoIndexStatus = useRepoIndexStore((s) => s.status);
  const repoIndexStats = useRepoIndexStore((s) => s.stats);
  const repoIndexEnabled = useRepoIndexStore((s) => s.enabled);
  const rebuildRepoIndex = useRepoIndexStore((s) => s.rebuildIndex);
  const setSmartContextOpen = useRepoIndexStore((s) => s.setInspectorOpen);

  useEffect(() => {
    if (rootPath) {
      void rebuildRepoIndex();
    }
  }, [rootPath, rebuildRepoIndex]);
  const activeTab = openTabs.find((t) => t.id === activeTabId) ?? null;
  const hasActiveFileTab = Boolean(activeTab && activeTab.kind !== "extension" && activeTab.kind !== "git-diff");
  const hasDirtyFiles = openTabs.some((t) => t.dirty);
  const canRun = Boolean(
    (runMode === "file" && activeTab?.path) || (runMode === "project" && rootPath)
  );

  const handleRun = async () => {
    try {
      if (activeTab?.dirty && activeTab.path) {
        await saveActiveFile();
      }
      if (runMode === "file" && isHtmlFilePath(activeTab?.path)) {
        await openLivePreview(activeTab?.path);
        return;
      }
      const needsOpen = !showTerminal;
      if (needsOpen) {
        toggleTerminal();
        await new Promise((r) => setTimeout(r, 250));
      }
      await runTarget(runMode, activeTab?.path ?? null);
    } catch (err) {
      useWorkspaceStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const dapStatus = useDapStore((s) => s.status);
  const handleDebug = async () => {
    useWorkspaceStore.getState().selectSidebarView("debug");
    if (activeTab?.path) {
      await useDapStore.getState().startDebugging({
        programPath: activeTab.path,
        sourceContent: activeTab.content,
      });
    }
  };

  const handleStop = async () => {
    try {
      await stopRun();
    } catch (err) {
      useWorkspaceStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <header className="buz-header-container flex h-10 min-w-0 shrink-0 items-center justify-between gap-1.5 overflow-hidden border-b border-border bg-background px-2 select-none">
      {/* Left: Brand + Menubar */}
      <div className="flex min-w-0 shrink-0 items-center gap-1">
        <span className="shrink-0 whitespace-nowrap px-1.5 text-xs font-semibold tracking-tight text-foreground">
          Buz IDE
        </span>

        <Menubar className="h-7 shrink-0 border-none bg-transparent p-0 shadow-none">
          <MenubarMenu>
            <MenubarTrigger className="h-7 shrink-0 whitespace-nowrap px-2 text-xs font-normal">
              File
            </MenubarTrigger>
            <MenubarContent>
              <MenubarItem onClick={openNewFilePalette}>
                New File
                <MenubarShortcut>Ctrl+N</MenubarShortcut>
              </MenubarItem>
              <MenubarItem disabled={!hasWorkspace} onClick={openQuickOpen}>
                Quick Open...
                <MenubarShortcut>Ctrl+P</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => void openFilePicker()}>
                Open File...
                <MenubarShortcut>Ctrl+O</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => void openFolderPicker()}>
                Open Folder...
              </MenubarItem>
              <MenubarSub>
                <MenubarSubTrigger>Open Recent</MenubarSubTrigger>
                <MenubarSubContent className="max-w-xs">
                  {recentFolders.length === 0 ? (
                    <MenubarItem disabled>No Recent Folders</MenubarItem>
                  ) : (
                    recentFolders.map((rf) => (
                      <MenubarItem
                        key={rf.path}
                        onClick={() => void openFolder(rf.path)}
                        className="flex flex-col items-start gap-0.5"
                      >
                        <span className="text-xs font-medium">{rf.name}</span>
                        <span className="max-w-[240px] truncate text-[10px] text-muted-foreground">
                          {rf.path}
                        </span>
                      </MenubarItem>
                    ))
                  )}
                  <MenubarSeparator />
                  <MenubarItem
                    disabled={recentFolders.length === 0}
                    onClick={clearRecentFolders}
                  >
                    Clear Recently Opened
                  </MenubarItem>
                </MenubarSubContent>
              </MenubarSub>
              <MenubarSeparator />
              <MenubarItem
                disabled={!activeTabId}
                onClick={() => void saveActiveFile()}
              >
                {activeTab && !activeTab.path ? "Save As..." : "Save"}
                <MenubarShortcut>Ctrl+S</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!hasDirtyFiles}
                onClick={() => void saveAllDirtyFiles()}
              >
                Save All
                <MenubarShortcut>Ctrl+Shift+S</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => openSettings()}>
                Settings...
                <MenubarShortcut>Ctrl+,</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!configPath}
                onClick={() => configPath && void openFile(configPath)}
              >
                Open config.json
              </MenubarItem>
              <MenubarItem onClick={() => void initConfig()}>
                Reload config.json
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem disabled={!rootPath} onClick={closeFolder}>
                Close Folder
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger className="h-7 shrink-0 whitespace-nowrap px-2 text-xs font-normal">
              Edit
            </MenubarTrigger>
            <MenubarContent>
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("undo")}
              >
                Undo
                <MenubarShortcut>Ctrl+Z</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("redo")}
              >
                Redo
                <MenubarShortcut>Ctrl+Y</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("cut")}
              >
                Cut
                <MenubarShortcut>Ctrl+X</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("copy")}
              >
                Copy
                <MenubarShortcut>Ctrl+C</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("paste")}
              >
                Paste
                <MenubarShortcut>Ctrl+V</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("selectAll")}
              >
                Select All
                <MenubarShortcut>Ctrl+A</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem
                disabled={!hasActiveFileTab}
                onClick={() => dispatchEditorCommand("find")}
              >
                Find in File
                <MenubarShortcut>Ctrl+F</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!rootPath}
                onClick={openSearchPanel}
              >
                Find in Files
                <MenubarShortcut>Ctrl+Shift+F</MenubarShortcut>
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger className="h-7 shrink-0 whitespace-nowrap px-2 text-xs font-normal">
              View
            </MenubarTrigger>
            <MenubarContent>
              <MenubarItem disabled={!hasWorkspace} onClick={toggleExplorer}>
                {showExplorer ? "Hide Explorer" : "Show Explorer"}
              </MenubarItem>
              <MenubarItem disabled={!hasWorkspace} onClick={toggleAgentPanel}>
                {showAgentPanel ? "Hide Agent Panel" : "Show Agent Panel"}
              </MenubarItem>
              <MenubarItem disabled={!hasWorkspace} onClick={toggleTerminal}>
                {showTerminal ? "Hide Terminal" : "Show Terminal"}
              </MenubarItem>
              <MenubarItem
                disabled={!rootPath}
                onClick={() =>
                  void (livePreviewOpen ? closeLivePreview() : openLivePreview())
                }
              >
                {livePreviewOpen ? "Close Live Preview" : "Open Live Preview"}
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem
                disabled={!activeTabId}
                onClick={() => splitEditor("horizontal")}
              >
                Split Editor Right
                <MenubarShortcut>Ctrl+\</MenubarShortcut>
              </MenubarItem>
              <MenubarItem
                disabled={!activeTabId}
                onClick={() => splitEditor("vertical")}
              >
                Split Editor Down
              </MenubarItem>
              {splitDirection !== "none" && (
                <>
                  <MenubarItem onClick={toggleSplitDirection}>
                    {splitDirection === "horizontal"
                      ? "Switch to Top/Bottom Split"
                      : "Switch to Side-by-Side Split"}
                  </MenubarItem>
                  <MenubarItem onClick={closeSplitGroup}>
                    Close Split Editor
                  </MenubarItem>
                </>
              )}
              <MenubarSeparator />
              <MenubarItem disabled={!hasWorkspace} onClick={zoomEditorIn}>
                Zoom In Code
                <MenubarShortcut>Ctrl+=</MenubarShortcut>
              </MenubarItem>
              <MenubarItem disabled={!hasWorkspace} onClick={zoomEditorOut}>
                Zoom Out Code
                <MenubarShortcut>Ctrl+-</MenubarShortcut>
              </MenubarItem>
              <MenubarItem disabled={!hasWorkspace} onClick={resetEditorZoom}>
                Reset Code Zoom
                <MenubarShortcut>Ctrl+0</MenubarShortcut>
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem onClick={() => void zoomUiIn()}>
                Zoom In Interface
                <MenubarShortcut>Ctrl+Shift+=</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => void zoomUiOut()}>
                Zoom Out Interface
                <MenubarShortcut>Ctrl+Shift+-</MenubarShortcut>
              </MenubarItem>
              <MenubarItem onClick={() => void resetUiZoom()}>
                Reset Interface Zoom
                <MenubarShortcut>Ctrl+Shift+0</MenubarShortcut>
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger className="h-7 shrink-0 whitespace-nowrap px-2 text-xs font-normal">
              Terminal
            </MenubarTrigger>
            <MenubarContent>
              <MenubarItem disabled={!hasWorkspace} onClick={toggleTerminal}>
                {showTerminal ? "Close Terminal" : "Open Terminal"}
              </MenubarItem>
              <MenubarItem
                disabled={!hasWorkspace}
                onClick={() => {
                  if (!showTerminal) toggleTerminal();
                  useTerminalStore.getState().createTab();
                }}
              >
                New Terminal Tab
              </MenubarItem>
            </MenubarContent>
          </MenubarMenu>

          <MenubarMenu>
            <MenubarTrigger className="h-7 shrink-0 whitespace-nowrap px-2 text-xs font-normal">
              Help
            </MenubarTrigger>
            <MenubarContent>
              <MenubarItem onClick={() => useOnboardingStore.getState().openWizard(1)}>
                Setup Wizard (Onboarding)...
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem
                disabled={updateStatus === "checking" || updateStatus === "downloading"}
                onClick={() => void checkManually()}
              >
                {updateStatus === "checking"
                  ? "Checking for Updates..."
                  : "Check for Updates..."}
              </MenubarItem>
              <MenubarSeparator />
              <MenubarItem disabled>Buz IDE v0.1.0</MenubarItem>
            </MenubarContent>
          </MenubarMenu>
        </Menubar>
      </div>

      {/* Right: Run / Stop + Terminal + Context Transparency Badge */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5">
        {hasWorkspace && (
          <>
            <ButtonGroup>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 gap-1.5 px-2.5 text-xs"
                    disabled={!canRun}
                    onClick={() => void handleRun()}
                  >
                    <Play className="h-3.5 w-3.5 shrink-0 text-foreground" />
                    <span className="buz-header-label-md">Run</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Run ({runMode === "file" ? "Current File" : "Project"})
                </TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    data-testid="header-debug-btn"
                    className="h-7 gap-1 px-2 text-xs"
                    disabled={!activeTab?.path}
                    onClick={() => void handleDebug()}
                  >
                    <Bug className={`h-3.5 w-3.5 shrink-0 ${dapStatus === "paused" || dapStatus === "running" ? "text-amber-500" : "text-foreground"}`} />
                    <span className="buz-header-label-lg">Debug</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Debug Current File (F5)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    disabled={!showTerminal}
                    onClick={() => void handleStop()}
                  >
                    <Square className="h-3 w-3 text-destructive-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Stop running process (Ctrl+C)</TooltipContent>
              </Tooltip>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-1.5 text-xs"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setRunMode("file")}>
                    Run Mode: Current File {runMode === "file" ? "✓" : ""}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setRunMode("project")}>
                    Run Mode: Project {runMode === "project" ? "✓" : ""}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ButtonGroup>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant={showTerminal ? "secondary" : "ghost"}
                  className="h-7 w-7"
                  onClick={toggleTerminal}
                >
                  <Terminal className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Toggle Terminal ({config?.terminal.position ?? "bottom"})
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant={showExplorer ? "secondary" : "ghost"}
                  className="h-7 w-7"
                  onClick={toggleExplorer}
                >
                  <PanelLeft className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Toggle Explorer</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant={showAgentPanel ? "secondary" : "ghost"}
                  className="h-7 w-7"
                  onClick={toggleAgentPanel}
                >
                  <PanelRight className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Toggle Agent Panel</TooltipContent>
            </Tooltip>
          </>
        )}

        {rootPath && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="header-smart-context-btn"
                onClick={() => setSmartContextOpen(true)}
                className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium transition-colors ${
                  repoIndexEnabled
                    ? "border-border bg-secondary/60 text-foreground hover:bg-secondary"
                    : "border-border/60 bg-transparent text-muted-foreground hover:bg-secondary/50"
                }`}
              >
                <GitFork className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="buz-header-label-xl whitespace-nowrap">
                  {repoIndexStatus === "indexing"
                    ? "Indexing..."
                    : repoIndexStats
                    ? `Repo Map · ${repoIndexStats.totalFiles}f`
                    : "Repo Map"}
                </span>
              </button>
            </TooltipTrigger>
            <TooltipContent>
              Smart Context &amp; Repo Map Inspector (PageRank + BM25)
            </TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-testid="header-mcp-btn"
              onClick={() => openSettings("mcp")}
              className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors ${
                mcpToolCount > 0
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/15"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <Plug className="h-3.5 w-3.5 shrink-0" />
              <span className="buz-header-label-xl whitespace-nowrap">
                {mcpToolCount > 0 ? `MCP · ${mcpToolCount}t` : "MCP"}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>
            MCP Servers &amp; Agent Tools (.buz/mcp.json)
          </TooltipContent>
        </Tooltip>

        <PluginToolbarSlot location="header-right" />


      </div>
      <SmartContextModal />
    </header>
  );
}
