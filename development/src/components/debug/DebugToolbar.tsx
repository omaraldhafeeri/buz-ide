import { useEffect } from "react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Bug,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useChatStore } from "@/store/chatStore";
import { useDapStore } from "@/store/dapStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function DebugToolbar() {
  const {
    status,
    adapterLabel,
    programPath,
    activeFilePath,
    activeLine,
    stopReason,
    startDebugging,
    sendControl,
    buildAskBuzPrompt,
  } = useDapStore();

  const activeTab = useWorkspaceStore((s) =>
    s.openTabs.find((t) => t.id === s.activeTabId)
  );

  // Global IDE debug keyboard shortcuts (F5, F9, F10, F11, Shift+F5, Shift+F11)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F5" && !e.shiftKey) {
        e.preventDefault();
        if (status === "paused") {
          void sendControl("continue");
        } else if (status === "idle" && activeTab?.path) {
          void startDebugging({
            programPath: activeTab.path,
            sourceContent: activeTab.content,
          });
        }
      } else if (e.key === "F5" && e.shiftKey && (e.ctrlKey || e.metaKey)) {
        if (status === "running" || status === "paused") {
          e.preventDefault();
          const prog = useDapStore.getState().programPath;
          if (prog) {
            const tab = useWorkspaceStore.getState().openTabs.find((t) => t.path === prog);
            void startDebugging({ programPath: prog, sourceContent: tab?.content });
          }
        }
      } else if (e.key === "F5" && e.shiftKey) {
        if (status === "running" || status === "paused") {
          e.preventDefault();
          void sendControl("stop");
        }
      } else if (e.key === "F6" && status === "running") {
        e.preventDefault();
        void sendControl("pause");
      } else if (e.key === "F10" && status === "paused") {
        e.preventDefault();
        void sendControl("next");
      } else if (e.key === "F11" && !e.shiftKey && status === "paused") {
        e.preventDefault();
        void sendControl("stepIn");
      } else if (e.key === "F11" && e.shiftKey && status === "paused") {
        e.preventDefault();
        void sendControl("stepOut");
      } else if (e.key === "F9" && activeTab?.path) {
        e.preventDefault();
        const line = useWorkspaceStore.getState().cursor.line || 1;
        void useDapStore.getState().toggleBreakpoint(activeTab.path, line);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [status, activeTab, sendControl, startDebugging]);

  if (status === "idle" || status === "terminated") {
    return null;
  }

  const isPaused = status === "paused";
  const fileName =
    (activeFilePath ?? programPath)?.split(/[\\/]/).pop() ?? "file";

  const handleRestart = async () => {
    if (!programPath) return;
    const tab = useWorkspaceStore
      .getState()
      .openTabs.find((t) => t.path === programPath);
    await startDebugging({
      programPath,
      sourceContent: tab?.content,
    });
  };

  const handleAskBuzWhy = async () => {
    const ws = useWorkspaceStore.getState();
    if (!ws.showAgentPanel) {
      ws.toggleAgentPanel();
    }
    const targetPath = activeFilePath ?? programPath;
    const tab = ws.openTabs.find((t) => t.path === targetPath) ?? activeTab;
    let snippet = "";
    if (tab?.content && activeLine) {
      const lines = tab.content.split(/\r?\n/);
      const start = Math.max(0, activeLine - 6);
      const end = Math.min(lines.length, activeLine + 5);
      snippet = lines
        .slice(start, end)
        .map((l, idx) => {
          const ln = start + idx + 1;
          return `${ln === activeLine ? "▶ " : "  "}${ln}: ${l}`;
        })
        .join("\n");
    }
    const prompt = buildAskBuzPrompt(snippet);
    await useChatStore.getState().sendMessage(prompt);
  };

  return (
    <div
      data-testid="dap-debug-toolbar"
      className="buz-debug-toolbar flex h-9 min-w-0 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-card/90 px-3 text-xs select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={`inline-flex h-2 w-2 shrink-0 rounded-full ${
            isPaused
              ? stopReason === "exception"
                ? "bg-destructive animate-pulse"
                : "bg-amber-500 animate-pulse"
              : "bg-emerald-500 animate-pulse"
          }`}
        />
        <Bug className="h-3.5 w-3.5 shrink-0 text-amber-500" />
        <span className="min-w-0 truncate font-medium text-foreground">
          {isPaused
            ? `Paused (${stopReason ?? "step"}) · ${fileName}${activeLine ? `:L${activeLine}` : ""}`
            : status === "launching"
              ? "Launching DAP..."
              : `Running · ${fileName}`}
        </span>
        {adapterLabel && (
          <span className="buz-debug-adapter inline-flex max-w-[140px] shrink-0 truncate rounded border border-border bg-secondary/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {adapterLabel}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {status === "running" ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                data-testid="dap-btn-pause"
                onClick={() => void sendControl("pause")}
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
              >
                <Pause className="h-3 w-3 shrink-0 text-amber-500" />
                <span className="buz-debug-label">Pause</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Pause execution (F6)</TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="sm"
                variant="secondary"
                data-testid="dap-btn-continue"
                disabled={!isPaused}
                onClick={() => void sendControl("continue")}
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
              >
                <Play className="h-3 w-3 shrink-0 text-emerald-500" />
                <span className="buz-debug-label">Continue</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Continue (F5)</TooltipContent>
          </Tooltip>
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              data-testid="dap-btn-step-over"
              disabled={!isPaused}
              onClick={() => void sendControl("next")}
              className="h-6 w-6 shrink-0"
              aria-label="Step Over"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Step Over (F10)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              data-testid="dap-btn-step-into"
              disabled={!isPaused}
              onClick={() => void sendControl("stepIn")}
              className="h-6 w-6 shrink-0"
              aria-label="Step Into"
            >
              <ArrowDownToLine className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Step Into (F11)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              data-testid="dap-btn-step-out"
              disabled={!isPaused}
              onClick={() => void sendControl("stepOut")}
              className="h-6 w-6 shrink-0"
              aria-label="Step Out"
            >
              <ArrowUpFromLine className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Step Out (Shift+F11)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              data-testid="dap-btn-restart"
              onClick={() => void handleRestart()}
              className="h-6 w-6 shrink-0"
              aria-label="Restart Debugging"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Restart (Ctrl+Shift+F5)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              data-testid="dap-btn-stop"
              onClick={() => void sendControl("stop")}
              className="h-6 w-6 shrink-0 text-destructive hover:text-destructive"
              aria-label="Stop Debugging"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Stop Debugging (Shift+F5)</TooltipContent>
        </Tooltip>

        <span className="mx-0.5 h-4 w-px shrink-0 bg-border/70" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant="secondary"
              data-testid="dap-btn-ask-buz"
              disabled={!isPaused}
              onClick={() => void handleAskBuzWhy()}
              className="h-6 shrink-0 gap-1 border border-amber-500/30 bg-amber-500/10 px-2 text-[11px] text-amber-500 hover:bg-amber-500/20"
            >
              <Sparkles className="h-3 w-3 shrink-0" />
              <span className="buz-debug-label">Ask Buz Why</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            Send live stack, locals, and paused line to Buz AI Agent
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
