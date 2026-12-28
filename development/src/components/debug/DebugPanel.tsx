import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bug,
  Check,
  ChevronDown,
  Copy,
  Cpu,
  Pencil,
  ChevronRight,
  Circle,
  Diamond,
  Download,
  FileCode2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DapVariable, detectDapLanguage, findMatchingLaunchConfig } from "@/lib/dap";
import { BreakpointEntry, useDapStore } from "@/store/dapStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

function SectionHeader({
  title,
  count,
  open,
  onToggle,
  rightAction,
}: {
  title: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  rightAction?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-1.5 border-y border-border/60 bg-secondary/40 px-2.5 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground select-none">
      <button
        type="button"
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-foreground"
      >
        {open ? (
          <ChevronDown className="h-3 w-3 shrink-0" />
        ) : (
          <ChevronRight className="h-3 w-3 shrink-0" />
        )}
        <span className="truncate">{title}</span>
        {typeof count === "number" && (
          <span className="shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {count}
          </span>
        )}
      </button>
      {rightAction}
    </div>
  );
}

function VariableTreeNode({
  variable,
  scopeRef = 0,
  editable = false,
  depth = 0,
}: {
  variable: DapVariable;
  scopeRef?: number;
  editable?: boolean;
  depth?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(variable.value);
  const [copied, setCopied] = useState(false);
  const childrenByRef = useDapStore((s) => s.childrenByRef);
  const expandVariable = useDapStore((s) => s.expandVariable);
  const setVariableValue = useDapStore((s) => s.setVariableValue);

  const isExpandable = variable.variablesReference > 0;
  const cachedChildren = childrenByRef[variable.variablesReference];
  const children = cachedChildren ?? [];
  const canEdit = editable && scopeRef > 0 && depth === 0 && !isExpandable;

  useEffect(() => {
    if (expanded && isExpandable && !cachedChildren) {
      void expandVariable(variable.variablesReference);
    }
  }, [expanded, isExpandable, cachedChildren, variable.variablesReference, expandVariable]);

  const handleToggle = async () => {
    if (!isExpandable) return;
    if (!expanded) {
      await expandVariable(variable.variablesReference);
    }
    setExpanded((v) => !v);
  };

  const handleStartEdit = () => {
    if (!canEdit) return;
    setDraft(variable.value);
    setEditing(true);
  };

  const handleCommitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) {
      setEditing(false);
      return;
    }
    await setVariableValue(scopeRef, variable.name, draft.trim());
    setEditing(false);
  };

  const handleCopy = () => {
    try {
      void navigator.clipboard?.writeText(variable.value);
    } catch {
      // ignore clipboard errors
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div>
      <div
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
        data-testid={`dap-var-${variable.name}`}
        className="group flex items-center justify-between gap-1.5 rounded px-1 py-0.5 hover:bg-secondary/50"
      >
        <div className="flex min-w-0 items-center gap-1">
          {isExpandable ? (
            <button
              type="button"
              data-testid={`dap-var-expand-${variable.name}`}
              onClick={() => void handleToggle()}
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
              aria-label={`Expand ${variable.name}`}
            >
              {expanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="inline-block h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate font-medium text-foreground">
            {variable.name}
            {variable.varType && (
              <span className="ms-1 text-[10px] font-normal text-muted-foreground">
                : {variable.varType}
              </span>
            )}
          </span>
        </div>

        {editing ? (
          <form onSubmit={(e) => void handleCommitEdit(e)} className="flex items-center gap-1">
            <Input
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setEditing(false);
              }}
              onBlur={() => setEditing(false)}
              data-testid={`dap-var-input-${variable.name}`}
              className="h-5 w-20 px-1 font-mono text-[10px]"
            />
            <button
              type="submit"
              onMouseDown={(e) => e.preventDefault()}
              data-testid={`dap-var-save-${variable.name}`}
              title="Apply value"
              className="inline-flex h-5 w-5 items-center justify-center rounded bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
            >
              <Check className="h-3 w-3" />
            </button>
          </form>
        ) : (
          <div className="flex max-w-[54%] shrink-0 items-center gap-1">
            <span
              title={canEdit ? `${variable.value} (double-click to edit)` : variable.value}
              onDoubleClick={handleStartEdit}
              className={`truncate text-right text-emerald-500 ${canEdit ? "cursor-text" : ""}`}
            >
              {variable.value}
            </span>
            <button
              type="button"
              data-testid={`dap-var-copy-${variable.name}`}
              onClick={handleCopy}
              title="Copy value"
              className="hidden h-3.5 w-3.5 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground group-hover:inline-flex"
            >
              {copied ? (
                <Check className="h-2.5 w-2.5 text-emerald-500" />
              ) : (
                <Copy className="h-2.5 w-2.5" />
              )}
            </button>
            {canEdit && (
              <button
                type="button"
                data-testid={`dap-var-edit-${variable.name}`}
                onClick={handleStartEdit}
                title="Edit value live (Set Variable)"
                className="hidden h-3.5 w-3.5 shrink-0 items-center justify-center text-muted-foreground hover:text-amber-500 group-hover:inline-flex"
              >
                <Pencil className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {isExpandable && expanded && children.length > 0 && (
        <div data-testid={`dap-var-children-${variable.name}`}>
          {children.map((child) => (
            <VariableTreeNode
              key={`${variable.variablesReference}:${child.name}`}
              variable={child}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function BreakpointRow({
  bp,
  onJump,
}: {
  bp: BreakpointEntry;
  onJump: () => void;
}) {
  const { toggleBreakpointEnabled, updateBreakpointConfig, removeBreakpoint } =
    useDapStore();
  const [editing, setEditing] = useState(false);
  const [cond, setCond] = useState(bp.condition ?? "");
  const [hitCond, setHitCond] = useState(bp.hitCondition ?? "");
  const [logMsg, setLogMsg] = useState(bp.logMessage ?? "");

  const name = bp.path.split(/[\\/]/).pop() ?? bp.path;
  const isLogpoint = Boolean(bp.logMessage);
  const isConditional = Boolean(bp.condition);
  const hasHitCond = Boolean(bp.hitCondition);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateBreakpointConfig(bp.path, bp.line, {
      condition: cond,
      hitCondition: hitCond,
      logMessage: logMsg,
    });
    setEditing(false);
  };

  return (
    <div className="rounded border border-transparent hover:border-border/50">
      <div className="flex items-center justify-between gap-1.5 rounded px-1 py-0.5 hover:bg-secondary/50">
        <div className="flex min-w-0 items-center gap-1.5">
          <input
            type="checkbox"
            checked={bp.enabled}
            onChange={() => void toggleBreakpointEnabled(bp.path, bp.line)}
            className="h-3 w-3 accent-red-500"
          />
          {isLogpoint ? (
            <Diamond className="h-2.5 w-2.5 shrink-0 fill-purple-500 text-purple-500" />
          ) : (
            <Circle
              className={`h-2.5 w-2.5 shrink-0 ${
                !bp.enabled
                  ? "text-muted-foreground"
                  : isConditional
                    ? "fill-orange-500 text-orange-500"
                    : "fill-red-500 text-red-500"
              }`}
            />
          )}
          <button
            type="button"
            onClick={onJump}
            className="truncate text-left font-mono text-xs text-foreground hover:underline"
          >
            {name}:{bp.line}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid={`dap-bp-edit-${bp.line}`}
            onClick={() => setEditing((v) => !v)}
            title="Edit Condition / Logpoint"
            className="text-muted-foreground hover:text-foreground"
          >
            <SlidersHorizontal className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => void removeBreakpoint(bp.path, bp.line)}
            className="text-muted-foreground hover:text-destructive"
            aria-label={`Remove breakpoint ${name}:${bp.line}`}
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {(isConditional || hasHitCond || isLogpoint) && !editing && (
        <div className="flex flex-wrap gap-1 px-6 pb-1 font-mono text-[10px]">
          {isConditional && (
            <span className="rounded bg-orange-500/15 px-1.5 py-0.2 text-orange-500">
              if: {bp.condition}
            </span>
          )}
          {hasHitCond && (
            <span className="rounded bg-sky-500/15 px-1.5 py-0.2 text-sky-400">
              hit: {bp.hitCondition}
            </span>
          )}
          {isLogpoint && (
            <span className="rounded bg-purple-500/15 px-1.5 py-0.2 text-purple-400">
              log: {bp.logMessage}
            </span>
          )}
        </div>
      )}

      {editing && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-1.5 border-t border-border/50 bg-card/70 p-2"
        >
          <Input
            value={cond}
            onChange={(e) => setCond(e.target.value)}
            placeholder="Condition (e.g. x > 5)"
            data-testid={`dap-bp-cond-input-${bp.line}`}
            className="h-6 font-mono text-[10px]"
          />
          <Input
            value={hitCond}
            onChange={(e) => setHitCond(e.target.value)}
            placeholder="Hit count (e.g. 3 or >=2)"
            data-testid={`dap-bp-hit-input-${bp.line}`}
            className="h-6 font-mono text-[10px]"
          />
          <Input
            value={logMsg}
            onChange={(e) => setLogMsg(e.target.value)}
            placeholder="Logpoint message (e.g. val={x})"
            data-testid={`dap-bp-log-input-${bp.line}`}
            className="h-6 font-mono text-[10px]"
          />
          <div className="flex justify-end gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setEditing(false)}
              className="h-5 px-2 text-[10px]"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              data-testid={`dap-bp-save-${bp.line}`}
              className="h-5 px-2 text-[10px]"
            >
              Save
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function DebugPanel() {
  const {
    status,
    adapterLabel,
    adapters,
    launchConfigs,
    launchConfigExists,
    selectedLaunchConfigName,
    exceptionFilters,
    installingAdapterId,
    installMessage,
    installSuccess,
    stopReason,
    stopDescription,
    lastError,
    programPath,
    activeThreadId,
    activeFrameId,
    breakpointsByPath,
    threads,
    stackFrames,
    scopes,
    watches,
    consoleEntries,
    disassembly,
    memoryDump,
    loadAdapters,
    loadLaunchConfigs,
    initLaunchJson,
    setSelectedLaunchConfig,
    toggleExceptionFilter,
    installAdapter,
    startDebugging,
    sendControl,
    selectThread,
    selectFrame,
    clearAllBreakpoints,
    addWatch,
    removeWatch,
    evalConsole,
    clearConsole,
    loadMemoryAndDisassembly,
  } = useDapStore();

  const { openTabs, activeTabId, openFile, openFileAtLocation } = useWorkspaceStore();
  const activeTab = useMemo(
    () => openTabs.find((t) => t.id === activeTabId && t.kind === "file") ?? null,
    [openTabs, activeTabId]
  );

  const [openVars, setOpenVars] = useState(true);
  const [openWatch, setOpenWatch] = useState(true);
  const [openStack, setOpenStack] = useState(true);
  const [openBps, setOpenBps] = useState(true);
  const [openConsole, setOpenConsole] = useState(true);
  const [openMemory, setOpenMemory] = useState(false);
  const [scopeOpenMap, setScopeOpenMap] = useState<Record<string, boolean>>({});
  const [memTab, setMemTab] = useState<"disasm" | "hex">("disasm");

  const [watchInput, setWatchInput] = useState("");
  const [consoleInput, setConsoleInput] = useState("");

  useEffect(() => {
    void loadAdapters();
    void loadLaunchConfigs();
  }, [loadAdapters, loadLaunchConfigs]);

  useEffect(() => {
    if (launchConfigs.length === 0) return;
    const currentCfg = launchConfigs.find((c) => c.name === selectedLaunchConfigName);
    if (currentCfg?.request === "attach") return;
    const targetPath = status === "idle" ? activeTab?.path : (programPath ?? activeTab?.path);
    if (!targetPath) return;
    const lang = detectDapLanguage(targetPath);
    const matched = findMatchingLaunchConfig(launchConfigs, lang);
    if (matched && matched.name !== selectedLaunchConfigName) {
      setSelectedLaunchConfig(matched.name);
    }
  }, [activeTab?.path, programPath, launchConfigs, selectedLaunchConfigName, setSelectedLaunchConfig, status]);

  useEffect(() => {
    if (openMemory && status === "paused") {
      void loadMemoryAndDisassembly();
    }
  }, [openMemory, status, activeFrameId, loadMemoryAndDisassembly]);

  const allBreakpoints = useMemo(() => {
    return Object.values(breakpointsByPath).flat();
  }, [breakpointsByPath]);

  const totalVars = useMemo(
    () => scopes.reduce((sum, s) => sum + s.variables.length, 0),
    [scopes]
  );

  const debugpyAdapter = useMemo(
    () => adapters.find((a) => a.id === "debugpy") ?? null,
    [adapters]
  );

  const selectedCfg = useMemo(
    () => launchConfigs.find((c) => c.name === selectedLaunchConfigName) ?? launchConfigs[0] ?? null,
    [launchConfigs, selectedLaunchConfigName]
  );
  const isAttachCfg = selectedCfg?.request === "attach";
  const isActive = status === "running" || status === "paused" || status === "launching";

  const handleStartOrStop = async () => {
    if (isActive) {
      await sendControl("stop");
      return;
    }
    if (!isAttachCfg && !activeTab?.path) return;
    await startDebugging({
      programPath: activeTab?.path ?? selectedCfg?.program ?? "attach",
      sourceContent: activeTab?.content,
    });
  };

  const handleOpenLaunchJson = async () => {
    const path = await initLaunchJson();
    if (path) {
      await openFile(path);
    }
  };

  const handleAddWatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!watchInput.trim()) return;
    await addWatch(watchInput.trim());
    setWatchInput("");
  };

  const handleConsoleEval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consoleInput.trim()) return;
    await evalConsole(consoleInput.trim());
    setConsoleInput("");
  };

  return (
    <div
      data-testid="dap-debug-panel"
      className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground"
    >
      {/* Panel Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border/60 px-3">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          <Bug className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span className="truncate">Run & Debug</span>
        </div>
        {adapterLabel && (
          <span className="max-w-[130px] truncate rounded border border-border bg-secondary/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {adapterLabel}
          </span>
        )}
      </div>

      {/* Launch Configuration Selector + Primary Launch / Stop Action */}
      <div className="shrink-0 space-y-2 border-b border-border/60 p-2.5">
        {launchConfigs.length > 0 && (
          <div className="flex items-center gap-1">
            <select
              aria-label="Launch configuration"
              data-testid="dap-launch-config-select"
              value={selectedLaunchConfigName ?? launchConfigs[0]?.name ?? ""}
              onChange={(e) => setSelectedLaunchConfig(e.target.value)}
              disabled={isActive}
              className="h-8 min-w-0 flex-1 truncate rounded border border-border bg-secondary/40 px-2 text-xs text-foreground focus:border-primary focus:outline-none disabled:opacity-60"
            >
              {launchConfigs.map((cfg) => (
                <option key={cfg.name} value={cfg.name} className="bg-background text-foreground">
                  {cfg.name}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="icon"
              variant="outline"
              data-testid="dap-launch-json-btn"
              onClick={() => void handleOpenLaunchJson()}
              title={
                launchConfigExists
                  ? "Open .buz/launch.json"
                  : "Create & Open .buz/launch.json"
              }
              className="h-7 w-7 shrink-0"
            >
              <FileCode2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        )}

        <Button
          size="sm"
          variant={isActive ? "destructive" : "default"}
          data-testid="dap-start-stop-btn"
          disabled={!isActive && !isAttachCfg && !activeTab?.path}
          onClick={() => void handleStartOrStop()}
          title={
            isActive
              ? "Stop Debugging (Shift+F5)"
              : isAttachCfg
                ? `Attach ${selectedCfg?.host ?? "127.0.0.1"}:${selectedCfg?.port ?? 5678} (F5)`
                : activeTab
                  ? `Debug ${activeTab.name} (F5)`
                  : "Open a file to Debug"
          }
          className="h-8 w-full min-w-0 overflow-hidden gap-1.5 px-2 text-xs font-medium"
        >
          {isActive ? (
            <>
              <Square className="h-3.5 w-3.5 shrink-0 fill-current" />
              <span className="min-w-0 truncate">Stop Debugging (Shift+F5)</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5 shrink-0 fill-current" />
              <span className="min-w-0 truncate">
                {isAttachCfg ? `Attach ${selectedCfg?.host ?? "127.0.0.1"}:${selectedCfg?.port ?? 5678} (F5)` : activeTab ? `Debug ${activeTab.name} (F5)` : "Open a file to Debug"}
              </span>
            </>
          )}
        </Button>

        {stopReason === "exception" && stopDescription && (
          <div
            data-testid="dap-exception-banner"
            className="flex items-start gap-1.5 rounded border border-destructive/50 bg-destructive/15 px-2.5 py-2 text-xs font-medium text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{stopDescription}</span>
          </div>
        )}

        {lastError && (
          <div className="rounded border border-destructive/50 bg-destructive/15 px-2.5 py-2 text-xs font-medium text-destructive">
            {lastError}
          </div>
        )}

        {adapters.length > 0 && !isActive && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {adapters.map((a) => (
                <span
                  key={a.id}
                  title={a.available ? `${a.label} (${a.version ?? "ready"})` : a.installHint}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
                    a.available
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                      : "border-border bg-secondary/40 text-muted-foreground"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      a.available ? "bg-emerald-500" : "bg-muted-foreground/50"
                    }`}
                  />
                  {a.id}
                </span>
              ))}
            </div>

            {debugpyAdapter && !debugpyAdapter.available && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="dap-install-debugpy-btn"
                disabled={installingAdapterId !== null}
                onClick={() => void installAdapter("debugpy")}
                className="h-8 w-full gap-1.5 border-amber-500/40 bg-amber-500/10 text-xs font-medium text-amber-600 dark:text-amber-400 hover:bg-amber-500/20"
              >
                {installingAdapterId === "debugpy" ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Installing debugpy...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3 w-3" />
                    <span>Install debugpy (1-Click)</span>
                  </>
                )}
              </Button>
            )}

            {installMessage && (
              <div
                data-testid="dap-install-message"
                className={`rounded border px-2.5 py-1.5 text-xs ${
                  installSuccess
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-500"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }`}
              >
                {installMessage}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Inspector Sections */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* 1. VARIABLES (Expandable Tree) */}
        <SectionHeader
          title="Variables"
          count={totalVars}
          open={openVars}
          onToggle={() => setOpenVars((v) => !v)}
        />
        {openVars && (
          <div data-testid="dap-variables-section" className="px-2 py-2 text-xs">
            {scopes.length === 0 ? (
              <p className="px-1 text-xs text-muted-foreground">
                Start debugging and pause at a line to inspect variables.
              </p>
            ) : (
              <div className="space-y-1.5">
                {scopes.map((scope) => {
                  const isRegistersScope = /register/i.test(scope.name);
                  const isScopeOpen = scopeOpenMap[scope.name] ?? !isRegistersScope;
                  return (
                    <div key={scope.name} className="space-y-1">
                      <button
                        type="button"
                        onClick={() =>
                          setScopeOpenMap((prev) => ({
                            ...prev,
                            [scope.name]: !isScopeOpen,
                          }))
                        }
                        className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[10px] font-semibold uppercase tracking-wide text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                      >
                        {isScopeOpen ? (
                          <ChevronDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0" />
                        )}
                        <span className="truncate">{scope.name}</span>
                        <span className="ms-auto rounded bg-secondary/70 px-1 text-[9.5px] font-normal text-muted-foreground">
                          {scope.variables.length}
                        </span>
                      </button>
                      {isScopeOpen &&
                        (scope.variables.length === 0 ? (
                          <div className="pl-4 text-[11px] italic text-muted-foreground">
                            (empty)
                          </div>
                        ) : (
                          <div className="space-y-1 pl-1 font-mono text-xs">
                            {scope.variables.map((v) => (
                              <VariableTreeNode
                                key={`${scope.name}:${v.name}`}
                                variable={v}
                                scopeRef={scope.variablesReference}
                                editable={scope.name === "Locals"}
                              />
                            ))}
                          </div>
                        ))}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 2. WATCH */}
        <SectionHeader
          title="Watch"
          count={watches.length}
          open={openWatch}
          onToggle={() => setOpenWatch((v) => !v)}
        />
        {openWatch && (
          <div data-testid="dap-watch-section" className="space-y-1.5 px-2.5 py-2 text-xs">
            <form onSubmit={(e) => void handleAddWatch(e)} className="flex min-w-0 gap-1">
              <Input
                value={watchInput}
                onChange={(e) => setWatchInput(e.target.value)}
                placeholder="Add expression (e.g. x + y)"
                data-testid="dap-watch-input"
                className="h-8 min-w-0 flex-1 text-xs font-mono"
              />
              <Button
                type="submit"
                size="icon"
                variant="secondary"
                data-testid="dap-watch-add-btn"
                className="h-7 w-7 shrink-0"
                aria-label="Add Watch"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </form>
            {watches.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No watch expressions yet.
              </p>
            ) : (
              <div className="space-y-1 font-mono text-xs">
                {watches.map((w) => (
                  <div
                    key={w.id}
                    className="group flex min-w-0 items-center justify-between gap-1.5 overflow-hidden rounded px-1.5 py-0.5 hover:bg-secondary/50"
                  >
                    <span
                      className="min-w-0 flex-1 truncate text-foreground"
                      title={w.expression}
                    >
                      {w.expression}
                    </span>
                    <div className="flex min-w-0 max-w-[55%] shrink-0 items-center gap-1.5">
                      <span
                        className={`min-w-0 truncate ${
                          w.error ? "text-destructive" : "text-amber-500"
                        }`}
                        title={w.error ?? w.value ?? "—"}
                      >
                        {w.error ?? w.value ?? "—"}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeWatch(w.id)}
                        className="shrink-0 opacity-60 hover:opacity-100"
                        aria-label={`Remove watch ${w.expression}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3. CALL STACK */}
        <SectionHeader
          title="Call Stack"
          count={stackFrames.length}
          open={openStack}
          onToggle={() => setOpenStack((v) => !v)}
        />
        {openStack && (
          <div data-testid="dap-callstack-section" className="space-y-1.5 px-2.5 py-2 text-xs">
            {threads.length > 0 && (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-medium text-muted-foreground">Thread:</span>
                <select
                  aria-label="Active thread"
                  data-testid="dap-thread-select"
                  value={activeThreadId}
                  onChange={(e) => void selectThread(Number(e.target.value))}
                  className="h-6 min-w-0 flex-1 truncate rounded border border-border bg-secondary/40 px-1.5 font-mono text-[10px] text-foreground focus:border-primary focus:outline-none"
                >
                  {threads.map((t) => (
                    <option key={t.id} value={t.id} className="bg-background text-foreground">
                      #{t.id} {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {stackFrames.length === 0 ? (
              <p className="text-xs text-muted-foreground">Not paused.</p>
            ) : (
              <div className="space-y-0.5">
                {stackFrames.map((frame) => {
                  const isSelected = frame.id === activeFrameId;
                  return (
                    <button
                      key={frame.id}
                      type="button"
                      onClick={() => {
                        selectFrame(frame.id);
                        if (frame.sourcePath) {
                          void openFileAtLocation(frame.sourcePath, frame.line, frame.column);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                        isSelected
                          ? "bg-amber-500/15 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                      }`}
                    >
                      <span className="truncate font-mono">{frame.name}</span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {frame.sourceName ?? "file"}:{frame.line}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. BREAKPOINTS (Exception Filters + Conditional & Logpoint Editor) */}
        <SectionHeader
          title="Breakpoints"
          count={allBreakpoints.length}
          open={openBps}
          onToggle={() => setOpenBps((v) => !v)}
          rightAction={
            allBreakpoints.length > 0 ? (
              <button
                type="button"
                onClick={() => void clearAllBreakpoints()}
                title="Remove all breakpoints"
                className="p-0.5 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            ) : null
          }
        />
        {openBps && (
          <div data-testid="dap-breakpoints-section" className="space-y-2 px-2 py-2 text-xs">
            {/* Exception Breakpoints */}
            <div className="space-y-1 border-b border-border/50 pb-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-secondary/50">
                <input
                  type="checkbox"
                  data-testid="dap-ex-raised"
                  checked={exceptionFilters.raised}
                  onChange={() => void toggleExceptionFilter("raised")}
                  className="h-3 w-3 accent-amber-500"
                />
                <span className="text-foreground">Raised Exceptions</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-secondary/50">
                <input
                  type="checkbox"
                  data-testid="dap-ex-uncaught"
                  checked={exceptionFilters.uncaught}
                  onChange={() => void toggleExceptionFilter("uncaught")}
                  className="h-3 w-3 accent-amber-500"
                />
                <span className="text-foreground">Uncaught Exceptions</span>
              </label>
            </div>

            {allBreakpoints.length === 0 ? (
              <p className="px-1 text-xs text-muted-foreground">
                Click the left gutter beside any line number (or press F9) to add a breakpoint.
              </p>
            ) : (
              <div className="space-y-1">
                {allBreakpoints.map((bp) => (
                  <BreakpointRow
                    key={bp.id}
                    bp={bp}
                    onJump={() => void openFileAtLocation(bp.path, bp.line, 1)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* 5. DEBUG CONSOLE */}
        <SectionHeader
          title="Debug Console"
          count={consoleEntries.length}
          open={openConsole}
          onToggle={() => setOpenConsole((v) => !v)}
          rightAction={
            consoleEntries.length > 0 ? (
              <button
                type="button"
                onClick={clearConsole}
                title="Clear Debug Console"
                className="p-0.5 text-muted-foreground hover:text-foreground"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            ) : null
          }
        />
        {openConsole && (
          <div data-testid="dap-console-section" className="space-y-1.5 px-2.5 py-2 text-xs">
            <div className="max-h-48 space-y-1 overflow-y-auto rounded border border-border/60 bg-card/60 p-2 font-mono text-[13px] leading-relaxed">
              {consoleEntries.length === 0 ? (
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <Terminal className="h-3 w-3" />
                  <span>Console ready</span>
                </div>
              ) : (
                consoleEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={
                      entry.kind === "error" || entry.kind === "stderr"
                        ? "text-destructive break-all"
                        : entry.kind === "result"
                          ? "text-emerald-500 break-all"
                          : entry.kind === "input"
                            ? "text-amber-500 break-all"
                            : entry.kind === "system"
                              ? "text-muted-foreground break-all"
                              : "text-foreground break-all"
                    }
                  >
                    {entry.text}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={(e) => void handleConsoleEval(e)} className="flex min-w-0 gap-1">
              <Input
                value={consoleInput}
                onChange={(e) => setConsoleInput(e.target.value)}
                placeholder="Evaluate expression..."
                data-testid="dap-console-input"
                className="h-8 min-w-0 flex-1 font-mono text-xs"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                data-testid="dap-console-eval-btn"
                className="h-8 shrink-0 px-2.5 text-xs"
              >
                Eval
              </Button>
            </form>
          </div>
        )}

        {/* 6. DISASSEMBLY & MEMORY INSPECTOR (Systems / Security) */}
        <SectionHeader
          title="Disassembly & Memory"
          open={openMemory}
          onToggle={() => setOpenMemory((v) => !v)}
          rightAction={
            openMemory && status === "paused" ? (
              <button
                type="button"
                onClick={() => void loadMemoryAndDisassembly()}
                title="Refresh disassembly and memory dump"
                className="p-0.5 text-muted-foreground hover:text-foreground"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            ) : null
          }
        />
        {openMemory && (
          <div data-testid="dap-memory-section" className="space-y-1.5 px-2.5 py-2 text-xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="dap-tab-disasm"
                onClick={() => setMemTab("disasm")}
                className={`flex-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                  memTab === "disasm"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-500"
                    : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                }`}
              >
                Disassembly
              </button>
              <button
                type="button"
                data-testid="dap-tab-hex"
                onClick={() => setMemTab("hex")}
                className={`flex-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                  memTab === "hex"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-500"
                    : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                }`}
              >
                Hex Memory
              </button>
            </div>

            {status !== "paused" ? (
              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Cpu className="h-3 w-3" />
                <span>Pause execution to inspect instructions &amp; memory.</span>
              </div>
            ) : memTab === "disasm" ? (
              <div
                data-testid="dap-disasm-list"
                className="max-h-44 space-y-1 overflow-y-auto rounded border border-border/60 bg-card/60 p-2 font-mono text-xs"
              >
                {disassembly.length === 0 ? (
                  <span className="text-muted-foreground">No disassembly available.</span>
                ) : (
                  disassembly.map((ins) => (
                    <div key={ins.address} className="flex items-baseline gap-1.5 truncate">
                      <span className="shrink-0 text-amber-500">{ins.address}</span>
                      <span className="truncate text-foreground">{ins.instruction}</span>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div
                data-testid="dap-hex-dump"
                className="max-h-44 space-y-1 overflow-y-auto rounded border border-border/60 bg-card/60 p-2 font-mono text-xs"
              >
                {!memoryDump || memoryDump.hexRows.length === 0 ? (
                  <span className="text-muted-foreground">No memory dump available.</span>
                ) : (
                  <>
                    <div className="text-[9px] text-muted-foreground">
                      Base: {memoryDump.address}
                    </div>
                    {memoryDump.hexRows.map((hex, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-2">
                        <span className="truncate text-emerald-500">{hex}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {memoryDump.asciiRows[idx] ?? ""}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
