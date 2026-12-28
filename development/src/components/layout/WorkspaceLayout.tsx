import { useEffect, useState } from "react";
import {
  ArrowLeftRight,
  Blocks,
  Columns2,
  Copy,
  FolderOpen,
  GitBranch,
  Rows2,
  X,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { toSafeRelativeWorkspacePath } from "@/lib/workspace";
import { computeResponsivePanelBounds } from "@/lib/uiLayoutGuards";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ActivityBar } from "@/components/layout/ActivityBar";
import { FileTree } from "@/components/explorer/FileTree";
import { SearchPanel } from "@/components/search/SearchPanel";
import { GitPanel } from "@/components/git/GitPanel";
import { DebugPanel } from "@/components/debug/DebugPanel";
import { DebugToolbar } from "@/components/debug/DebugToolbar";
import { GitDiffTab } from "@/components/git/GitDiffTab";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { ExtensionsPanel } from "@/components/extensions/ExtensionsPanel";
import { LanguagePromptBanner } from "@/components/extensions/LanguagePromptBanner";
import { ExtensionDetailsTab } from "@/components/extensions/ExtensionDetailsTab";
import { CodeMirrorView } from "@/components/editor/CodeMirrorView";
import { TerminalPanel } from "@/components/terminal/TerminalPanel";
import { LivePreviewPanel } from "@/components/preview/LivePreviewPanel";
import { AtomicTodoPanel } from "@/components/todo/AtomicTodoPanel";
import { AgentChatPanel } from "@/components/chat/AgentChatPanel";
import { useConfigStore } from "@/store/configStore";
import {
  EditorGroup,
  OpenTab,
  useWorkspaceStore,
} from "@/store/workspaceStore";

function EditorGroupPane({ group }: { group: EditorGroup }) {
  const {
    rootPath,
    openTabs,
    activeTabId,
    splitDirection,
    activeGroup,
    primaryTabIds,
    secondaryTabIds,
    primaryActiveTabId,
    secondaryActiveTabId,
    setActiveTab,
    focusGroup,
    splitEditor,
    toggleSplitDirection,
    closeSplitGroup,
    moveTabToOtherGroup,
    closeTabInGroup,
    closeOtherTabs,
    closeTabsToRight,
    closeAllTabs,
    pinTab,
    revealWorkspacePath,
  } = useWorkspaceStore();

  const isSplit = splitDirection !== "none";
  const isFocusedGroup = !isSplit || activeGroup === group;

  const groupTabIds =
    !isSplit
      ? openTabs.map((t) => t.id)
      : group === "primary"
        ? primaryTabIds
        : secondaryTabIds;

  const tabMap = new Map(openTabs.map((t) => [t.id, t]));
  const groupTabs: OpenTab[] = groupTabIds
    .map((id) => tabMap.get(id))
    .filter((t): t is OpenTab => Boolean(t));

  const groupActiveTabId = !isSplit
    ? activeTabId
    : group === "primary"
      ? primaryActiveTabId ?? groupTabs[0]?.id ?? null
      : secondaryActiveTabId ?? groupTabs[0]?.id ?? null;

  if (groupTabs.length === 0) {
    return (
      <div
        onMouseDown={() => focusGroup(group)}
        className="flex h-full items-center justify-center text-xs text-muted-foreground select-none"
      >
        Select a file from Explorer or press Ctrl+N to create one.
      </div>
    );
  }

  return (
    <Tabs
      value={groupActiveTabId ?? undefined}
      onValueChange={(val) => setActiveTab(val, group)}
      onMouseDown={() => {
        if (isSplit && activeGroup !== group) {
          focusGroup(group);
        }
      }}
      data-testid={`editor-group-${group}`}
      className={`flex h-full min-w-0 flex-col overflow-hidden ${
        isSplit && isFocusedGroup ? "ring-1 ring-inset ring-emerald-500/30" : ""
      }`}
    >
      <div
        className={`flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border/60 px-1 ${
          isSplit && isFocusedGroup ? "bg-card/65" : "bg-card/35"
        }`}
      >
        <TabsList className="no-scrollbar h-8 min-w-0 flex-1 justify-start gap-1 overflow-x-auto bg-transparent p-0">
          {groupTabs.map((tab, tabIdx) => {
            const hasOthers = groupTabs.length > 1;
            const hasRight = tabIdx < groupTabs.length - 1;
            const hasFilePath =
              tab.kind !== "extension" &&
              tab.kind !== "git-diff" &&
              Boolean(tab.path);
            return (
              <ContextMenu key={`${group}:${tab.id}`}>
                <ContextMenuTrigger asChild>
                  <TabsTrigger
                    value={tab.id}
                    onDoubleClick={() => {
                      if (tab.isPreview) pinTab(tab.id);
                    }}
                    className="group h-7 shrink-0 gap-1.5 rounded-md px-2.5 text-xs data-[state=active]:bg-secondary"
                  >
                    {tab.kind === "extension" ? (
                      <Blocks className="h-3 w-3 shrink-0 text-muted-foreground" />
                    ) : tab.kind === "git-diff" ? (
                      <GitBranch className="h-3 w-3 shrink-0 text-emerald-400" />
                    ) : (
                      <FileTypeIcon fileName={tab.name} className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span
                      className={`max-w-[150px] truncate ${
                        tab.isPreview ? "italic" : ""
                      }`}
                    >
                      {tab.name}
                      {tab.dirty ? " •" : ""}
                    </span>
                    <span
                      role="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTabInGroup(tab.id, group);
                      }}
                      className="rounded p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </span>
                  </TabsTrigger>
                </ContextMenuTrigger>
                <ContextMenuContent
                  className="w-56"
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  <ContextMenuItem
                    onClick={() => splitEditor("horizontal", tab.id)}
                    className="gap-2 text-xs"
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    <span>Split Right</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => splitEditor("vertical", tab.id)}
                    className="gap-2 text-xs"
                  >
                    <Rows2 className="h-3.5 w-3.5" />
                    <span>Split Down</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => moveTabToOtherGroup(tab.id, group)}
                    className="gap-2 text-xs"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5" />
                    <span>
                      {isSplit ? "Move to Other Group" : "Move to Split Pane"}
                    </span>
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    onClick={() => closeTabInGroup(tab.id, group)}
                    className="gap-2 text-xs"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Close</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={!hasOthers}
                    onClick={() => closeOtherTabs(tab.id)}
                    className="text-xs"
                  >
                    <span>Close Others</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={!hasRight}
                    onClick={() => closeTabsToRight(tab.id)}
                    className="text-xs"
                  >
                    <span>Close to the Right</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={closeAllTabs}
                    className="text-xs"
                  >
                    <span>Close All</span>
                  </ContextMenuItem>
                  {hasFilePath && tab.path && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        onClick={() => void navigator.clipboard?.writeText(tab.path!)}
                        className="gap-2 text-xs"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Path</span>
                      </ContextMenuItem>
                      <ContextMenuItem
                        onClick={() => {
                          const rel =
                            toSafeRelativeWorkspacePath(tab.path, rootPath) ?? tab.name;
                          void navigator.clipboard?.writeText(rel);
                        }}
                        className="gap-2 text-xs"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy Relative Path</span>
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem
                        onClick={() => void revealWorkspacePath(tab.path!)}
                        className="gap-2 text-xs"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>Reveal in File Explorer</span>
                      </ContextMenuItem>
                    </>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </TabsList>

        {/* Right-side Editor Group Split Controls (VS Code style) */}
        <div className="flex shrink-0 items-center gap-0.5 pe-1">
          {!isSplit ? (
            <>
              <button
                type="button"
                data-testid="split-editor-right"
                onClick={() => splitEditor("horizontal", groupActiveTabId ?? undefined)}
                title="Split Editor Right (Ctrl+\)"
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Columns2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-testid="split-editor-down"
                onClick={() => splitEditor("vertical", groupActiveTabId ?? undefined)}
                title="Split Editor Down"
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Rows2 className="h-3.5 w-3.5" />
              </button>
            </>
          ) : group === "secondary" ? (
            <>
              <button
                type="button"
                data-testid="toggle-split-direction"
                onClick={toggleSplitDirection}
                title={
                  splitDirection === "horizontal"
                    ? "Switch to Vertical Split (Top / Bottom)"
                    : "Switch to Horizontal Split (Side by Side)"
                }
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {splitDirection === "horizontal" ? (
                  <Rows2 className="h-3.5 w-3.5" />
                ) : (
                  <Columns2 className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                data-testid="close-split-group"
                onClick={closeSplitGroup}
                title="Close Split & Merge Tabs"
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </>
          ) : null}
        </div>
      </div>

      {groupTabs.map((tab) => (
        <TabsContent
          key={`${group}:${tab.id}`}
          value={tab.id}
          className="mt-0 flex-1 overflow-hidden p-0 data-[state=inactive]:hidden"
        >
          {tab.kind === "extension" && tab.extensionId ? (
            <ExtensionDetailsTab extensionId={tab.extensionId} initialSection={tab.extensionSection ?? "details"} />
          ) : tab.kind === "git-diff" && tab.diffPath ? (
            <GitDiffTab relPath={tab.diffPath} staged={Boolean(tab.diffStaged)} />
          ) : (
            <div className="flex h-full flex-col overflow-hidden">
              <LanguagePromptBanner filePath={tab.path || tab.name} />
              <div className="min-h-0 flex-1 overflow-hidden">
                <CodeMirrorView tab={tab} group={group} />
              </div>
            </div>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function EditorSlot() {
  const splitDirection = useWorkspaceStore((s) => s.splitDirection);
  const isSplit = splitDirection !== "none";
  const groupDirection = splitDirection === "vertical" ? "vertical" : "horizontal";
  return (
    <ResizablePanelGroup direction={groupDirection} className="h-full min-h-0 min-w-0">
      <ResizablePanel
        id="editor-group-primary"
        order={1}
        defaultSize={isSplit ? 50 : 100}
        minSize={20}
        className="min-h-0 min-w-0 overflow-hidden"
      >
        <EditorGroupPane group="primary" />
      </ResizablePanel>
      {isSplit && (
        <>
          <ResizableHandle withHandle />
          <ResizablePanel
            id="editor-group-secondary"
            order={2}
            defaultSize={50}
            minSize={20}
            className="min-h-0 min-w-0 overflow-hidden"
          >
            <EditorGroupPane group="secondary" />
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}

function EditorArea() {
  const livePreviewOpen = useWorkspaceStore((s) => s.livePreviewOpen);
  const livePreviewMaximized = useWorkspaceStore((s) => s.livePreviewMaximized);
  if (!livePreviewOpen) {
    return <EditorSlot />;
  }
  if (livePreviewMaximized) {
    return <LivePreviewPanel />;
  }
  return (
    <ResizablePanelGroup direction="horizontal" className="h-full min-h-0 min-w-0">
      <ResizablePanel id="editor-code-pane" order={1} defaultSize={50} minSize={25} className="min-h-0 min-w-0 overflow-hidden">
        <EditorSlot />
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel id="editor-preview-pane" order={2} defaultSize={50} minSize={22} className="min-h-0 min-w-0 overflow-hidden">
        <LivePreviewPanel />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function useViewportWidth(): number {
  const [width, setWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

function AgentRightPanel() {
  return (
    <ResizablePanelGroup direction="vertical" className="h-full min-w-0 bg-card/30">
      {/* Top: Atomic To-Do Panel */}
      <ResizablePanel id="agent-todo" order={1} defaultSize={34} minSize={16} className="min-h-0 min-w-0 overflow-hidden">
        <AtomicTodoPanel />
      </ResizablePanel>

      <ResizableHandle withHandle />

      {/* Bottom: Live Agent Chat Panel */}
      <ResizablePanel id="agent-chat" order={2} defaultSize={66} minSize={35} className="min-h-0 min-w-0 overflow-hidden">
        <AgentChatPanel />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

export function WorkspaceLayout() {
  const { config } = useConfigStore();
  const {
    rootPath,
    showExplorer,
    activeSidebarView,
    showTerminal,
    showAgentPanel,
  } = useWorkspaceStore();

  const viewportWidth = useViewportWidth();
  const { leftMinPct, rightMinPct, centerMinPct, leftDefaultPct, rightDefaultPct } =
    computeResponsivePanelBounds(viewportWidth);
  const terminalPos = config?.terminal.position ?? "bottom";
  const showLeftSidebar =
    showExplorer &&
    (activeSidebarView === "extensions" ||
      activeSidebarView === "search" ||
      activeSidebarView === "git" ||
      activeSidebarView === "debug" ||
      Boolean(rootPath));

  return (
    <div className="flex flex-1 overflow-hidden">
      {/* Far Left: VS Code-style Activity Bar */}
      <ActivityBar />

      <ResizablePanelGroup direction="horizontal" className="flex-1 overflow-hidden">
        {/* Left Sidebar: Explorer, Search, Source Control, or Extensions */}
        {showLeftSidebar && (
          <>
            <ResizablePanel id="left-sidebar" order={1} defaultSize={leftDefaultPct} minSize={leftMinPct} maxSize={38} className="min-w-0 overflow-hidden">
              {activeSidebarView === "extensions" ? (
                <ExtensionsPanel />
              ) : activeSidebarView === "search" ? (
                <SearchPanel />
              ) : activeSidebarView === "git" ? (
                <GitPanel />
              ) : activeSidebarView === "debug" ? (
                <DebugPanel />
              ) : (
                <FileTree />
              )}
            </ResizablePanel>
            <ResizableHandle withHandle />
          </>
        )}

        {/* Center: Debug Toolbar + Editor + Integrated Terminal (bottom or side per config.json) */}
        <ResizablePanel id="center-editor" order={2} defaultSize={55} minSize={centerMinPct} className="min-w-0 overflow-hidden">
          <div className="flex h-full flex-col overflow-hidden">
          <DebugToolbar />
          <div className="flex-1 overflow-hidden">
          {showTerminal && terminalPos === "bottom" ? (
            <ResizablePanelGroup direction="vertical" className="h-full min-h-0 min-w-0">
              <ResizablePanel id="editor-main" order={1} defaultSize={70} minSize={30} className="min-h-0 min-w-0 overflow-hidden">
                <EditorArea />
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel id="terminal-bottom" order={2} defaultSize={30} minSize={15} className="min-h-0 min-w-0 overflow-hidden">
                <TerminalPanel />
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : showTerminal && (terminalPos === "left" || terminalPos === "right") ? (
            <ResizablePanelGroup direction="horizontal" className="h-full min-h-0 min-w-0">
              {terminalPos === "left" && (
                <>
                  <ResizablePanel id="terminal-left" order={1} defaultSize={35} minSize={20} className="min-h-0 min-w-0 overflow-hidden">
                    <TerminalPanel />
                  </ResizablePanel>
                  <ResizableHandle withHandle />
                </>
              )}
              <ResizablePanel id="editor-side" order={2} defaultSize={65} minSize={30} className="min-h-0 min-w-0 overflow-hidden">
                <EditorArea />
              </ResizablePanel>
              {terminalPos === "right" && (
                <>
                  <ResizableHandle withHandle />
                  <ResizablePanel id="terminal-right" order={3} defaultSize={35} minSize={20} className="min-h-0 min-w-0 overflow-hidden">
                    <TerminalPanel />
                  </ResizablePanel>
                </>
              )}
            </ResizablePanelGroup>
          ) : (
            <EditorArea />
          )}
          </div>
          </div>
        </ResizablePanel>

        {/* Right: Atomic To-Do (Top) + Agent Chat (Bottom) */}
        {showAgentPanel && (
          <>
            <ResizableHandle withHandle />
            <ResizablePanel id="right-agent" order={3} defaultSize={rightDefaultPct} minSize={rightMinPct} maxSize={46} className="min-w-0 overflow-hidden">
              <AgentRightPanel />
            </ResizablePanel>
          </>
        )}
      </ResizablePanelGroup>
    </div>
  );
}
