import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Eye,
  Shield,
  ShieldCheck,
  Terminal,
  Wrench,
  Zap,
  FileCode2,
  FileSearch,
  FolderOpen,
  ShieldAlert,
  GraduationCap,
  Lightbulb,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { MarkdownMessage } from "@/components/chat/MarkdownMessage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { InputGroup, InputGroupFooter } from "@/components/ui/input-group";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  AgentPermission,
  AgentStepEvent,
  detectTextDirection,
  onAgentEdit,
  onAgentStep,
  onLlmChunk,
  ProposedEdit,
} from "@/lib/llm";
import { useChatStore } from "@/store/chatStore";
import { CreatorProposalCard } from "@/components/chat/CreatorProposalCard";
import { ContextMeterBar } from "@/components/chat/ContextMeterBar";
import { computeContextMetrics, formatTokenCount } from "@/lib/contextCompaction";
import { computePopoverPosition, type ViewportPopoverStyle } from "@/lib/popoverPosition";
import { useTodoStore } from "@/store/todoStore";
import { usePluginStore } from "@/store/pluginStore";
import { collectAgentModeContributions, type SubAgentRunRecord } from "@/lib/agentPlugins";
import { resolveContributionIcon } from "@/components/extensions/PluginContributionSlots";
import { ModelPickerPopover } from "@/components/ai/ModelPickerPopover";
import { useConfigStore } from "@/store/configStore";
import { useLlmStore } from "@/store/llmStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

function stepIcon(step: AgentStepEvent) {
  if (step.status === "running") {
    return <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />;
  }
  if (step.status === "waiting") {
    return <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />;
  }
  if (step.status === "error") {
    return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-destructive" />;
  }
  switch (step.tool) {
    case "list_files":
      return <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    case "repo_map":
    case "find_files":
    case "search_code":
      return <FileSearch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    case "run_command":
      return <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    case "read_file":
    case "patch_file":
    case "propose_edit":
      return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
    default:
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />;
  }
}

function AgentActivityTimeline({
  steps,
  isStreaming,
  isArabicUi,
}: {
  steps: AgentStepEvent[];
  isStreaming: boolean;
  isArabicUi: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const toggleStep = (stepId: string) =>
    setOpenSteps((prev) => ({ ...prev, [stepId]: !prev[stepId] }));

  const waitingStep = [...steps].reverse().find((s) => s.status === "waiting");
  const runningStep = [...steps].reverse().find((s) => s.status === "running");
  const latestStep = steps[steps.length - 1];

  const headerLabel = waitingStep
    ? waitingStep.label
    : runningStep
    ? runningStep.label
    : isStreaming
    ? isArabicUi
      ? "جاري التفكير..."
      : "Thinking..."
    : latestStep
    ? latestStep.label
    : isArabicUi
    ? "تم إنجاز المطلوب"
    : "Completed";

  const isWaiting = Boolean(waitingStep);
  const isBusy = isStreaming && !isWaiting;

  return (
    <div
      data-testid="agent-activity-timeline"
      className="w-full min-w-0 select-none"
    >
      <button
        type="button"
        data-testid="agent-activity-toggle"
        onClick={() => setExpanded((v) => !v)}
        className="group inline-flex max-w-full items-center gap-1.5 py-0.5 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={expanded}
      >
        {isWaiting ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 animate-pulse" />
        ) : isBusy ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-muted-foreground" />
        ) : null}
        <span className="truncate font-normal">{headerLabel}</span>
        {steps.length > 0 && (
          expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80 transition-transform" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80 transition-transform" />
          )
        )}
      </button>

      {expanded && steps.length > 0 && (
        <div
          data-testid="agent-activity-steps"
          className="mt-1.5 ms-1.5 border-s border-border/60 ps-3 space-y-2 py-0.5"
        >
          {steps.map((step) => {
            const hasBrief =
              step.tool !== "propose_edit" &&
              Boolean(step.inputBrief || step.outputBrief || step.detail);
            const isStepOpen = Boolean(openSteps[step.stepId]);
            return (
              <div key={step.stepId} className="min-w-0">
                {hasBrief ? (
                  <button
                    type="button"
                    onClick={() => toggleStep(step.stepId)}
                    className="group flex w-full min-w-0 items-center gap-2 rounded px-1 py-0.5 -ms-1 text-left text-[11.5px] text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground"
                    aria-expanded={isStepOpen}
                  >
                    {stepIcon(step)}
                    <span
                      className={`truncate ${
                        step.status === "waiting"
                          ? "text-amber-800 dark:text-amber-300 font-medium"
                          : step.status === "error"
                          ? "text-destructive"
                          : "text-muted-foreground group-hover:text-foreground"
                      }`}
                    >
                      {step.label}
                    </span>
                    {isStepOpen ? (
                      <ChevronDown className="ms-auto h-3 w-3 shrink-0 text-muted-foreground/70" />
                    ) : (
                      <ChevronRight className="ms-auto h-3 w-3 shrink-0 text-muted-foreground/50 opacity-70 group-hover:opacity-100" />
                    )}
                  </button>
                ) : (
                  <div className="flex min-w-0 items-center gap-2 py-0.5 text-[11.5px] text-muted-foreground">
                    {stepIcon(step)}
                    <span
                      className={`truncate ${
                        step.status === "waiting"
                          ? "text-amber-800 dark:text-amber-300 font-medium"
                          : step.status === "error"
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                )}

                {hasBrief && isStepOpen && (
                  <div
                    dir="ltr"
                    className="mt-1 ms-5 rounded-md border border-border/50 bg-secondary/60 px-2.5 py-1.5 space-y-1 font-mono text-[10.5px] leading-snug"
                  >
                    {step.inputBrief && (
                      <div className="truncate text-foreground/85">
                        <span className="text-muted-foreground/75 me-1.5">$</span>
                        {step.inputBrief}
                      </div>
                    )}
                    {(step.outputBrief || step.detail) && (
                      <div
                        className={`break-words ${
                          step.status === "error" ? "text-destructive" : "text-muted-foreground"
                        }`}
                      >
                        <span className="text-muted-foreground/75 me-1.5">→</span>
                        {step.outputBrief ?? step.detail}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {!isStreaming && (
            <div className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-foreground/85" />
              <span>{isArabicUi ? "تم إنجاز المطلوب" : "Done"}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CoderApprovalCard({
  edit,
  isArabicUi,
  onApprove,
  onReject,
}: {
  edit: ProposedEdit;
  isArabicUi: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const [showResolvedDiff, setShowResolvedDiff] = useState(false);
  const isResolved = edit.status === "applied" || edit.status === "rejected";

  if (isResolved) {
    return (
      <div
        data-testid="coder-proposed-edit-card"
        dir={isArabicUi ? "rtl" : "ltr"}
        className="w-full min-w-0 overflow-hidden rounded-lg border border-border/60 bg-card/80"
      >
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {edit.status === "applied" ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            ) : (
              <X className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate font-mono text-[11px] text-foreground">
              {edit.path}
            </span>
            <Badge
              variant="outline"
              className={
                edit.status === "applied"
                  ? "h-4 border-emerald-500/40 bg-emerald-500/10 px-1.5 text-[9.5px] text-emerald-700 dark:text-emerald-400"
                  : "h-4 border-border/70 bg-accent/60 px-1.5 text-[9.5px] text-muted-foreground"
              }
            >
              {edit.status === "applied"
                ? edit.autoApplied
                  ? edit.actionKind === "command"
                    ? isArabicUi
                      ? "شُغّل تلقائياً"
                      : "Auto-ran"
                    : isArabicUi
                    ? "طُبّق تلقائياً"
                    : "Auto-applied"
                  : edit.actionKind === "command"
                  ? isArabicUi
                    ? "تم التشغيل"
                    : "Ran"
                  : isArabicUi
                  ? "تم التطبيق"
                  : "Applied"
                : isArabicUi
                ? "مرفوض"
                : "Rejected"}
            </Badge>
          </div>
          {edit.diff && (
            <button
              type="button"
              onClick={() => setShowResolvedDiff((v) => !v)}
              className="shrink-0 text-[10.5px] text-muted-foreground hover:text-foreground transition-colors"
            >
              {edit.actionKind === "command"
                ? showResolvedDiff
                  ? isArabicUi
                    ? "إخفاء الأمر"
                    : "Hide"
                  : isArabicUi
                  ? "عرض الأمر"
                  : "Command"
                : showResolvedDiff
                ? isArabicUi
                  ? "إخفاء الفروقات"
                  : "Hide diff"
                : isArabicUi
                ? "عرض الفروقات"
                : "Diff"}
            </button>
          )}
        </div>
        {showResolvedDiff && edit.diff && (
          <pre
            dir="ltr"
            className="max-h-48 overflow-auto border-t border-border/50 bg-popover px-2.5 py-1.5 font-mono text-[10.5px] leading-snug"
          >
            {edit.diff.split("\n").map((line, i) => {
              const cls =
                line.startsWith("+") && !line.startsWith("+++")
                  ? "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10"
                  : line.startsWith("-") && !line.startsWith("---")
                  ? "text-red-400 bg-red-500/10"
                  : line.startsWith("@@")
                  ? "text-sky-700 dark:text-sky-400"
                  : "text-muted-foreground";
              return (
                <div key={i} className={`whitespace-pre ${cls}`}>
                  {line}
                </div>
              );
            })}
          </pre>
        )}
      </div>
    );
  }

  return (
    <div
      data-testid="coder-proposed-edit-card"
      dir={isArabicUi ? "rtl" : "ltr"}
      className="w-full min-w-0 overflow-hidden rounded-xl border border-amber-500/50 bg-popover shadow-lg"
    >
      {/* Prominent Approval Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400 animate-pulse" />
          <span className="text-[11.5px] font-semibold text-amber-200">
            {edit.actionKind === "command"
              ? isArabicUi
                ? "مطلوب موافقتك لتشغيل الأمر"
                : "Command Approval Required"
              : isArabicUi
              ? "مطلوب موافقتك لتنفيذ التعديل"
              : "Approval Required"}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          {edit.actionKind === "command" ? (
            <Terminal className="h-3.5 w-3.5 shrink-0 text-amber-800 dark:text-amber-300" />
          ) : (
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-foreground/85" />
          )}
          <span className="truncate font-mono text-[11px] font-medium text-foreground">
            {edit.path}
          </span>
          {edit.isNewFile && (
            <Badge
              variant="outline"
              className="h-4 px-1 text-[9px] text-emerald-700 dark:text-emerald-400 border-emerald-500/40"
            >
              NEW
            </Badge>
          )}
        </div>
      </div>

      {edit.summary && (
        <div className="border-b border-border/50 bg-secondary/50 px-3 py-1.5 text-[11.5px] text-foreground/85">
          {edit.summary}
        </div>
      )}

      {edit.diff && (
        <pre
          dir="ltr"
          className="max-h-56 overflow-auto bg-popover px-3 py-2 font-mono text-[10.5px] leading-snug"
        >
          {edit.diff.split("\n").map((line, i) => {
            const cls =
              line.startsWith("+") && !line.startsWith("+++")
                ? "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10"
                : line.startsWith("-") && !line.startsWith("---")
                ? "text-red-400 bg-red-500/10"
                : line.startsWith("@@")
                ? "text-sky-700 dark:text-sky-400"
                : "text-muted-foreground";
            return (
              <div key={i} className={`whitespace-pre ${cls}`}>
                {line}
              </div>
            );
          })}
        </pre>
      )}

      {edit.error && (
        <div className="border-t border-destructive/40 bg-destructive/10 px-3 py-1.5 text-[11px] text-destructive">
          {edit.error}
        </div>
      )}

      {/* Prominent OpenCode-style Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-secondary/80 px-3 py-2">
        <span className="text-[10.5px] text-muted-foreground">
          {isArabicUi
            ? "الوكيل متوقف بانتظار قرارك للمتابعة"
            : "Agent is paused until you approve or reject"}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 gap-1 border-border bg-secondary px-2.5 text-[11px] text-foreground/85 hover:bg-accent hover:text-foreground"
            disabled={edit.status === "applying"}
            onClick={onReject}
          >
            <X className="h-3 w-3" />
            {isArabicUi ? "رفض" : "Reject"}
          </Button>
          <Button
            size="sm"
            variant="default"
            className="h-7 gap-1 px-3 text-[11px] font-medium"
            disabled={edit.status === "applying"}
            onClick={onApprove}
          >
            {edit.status === "applying" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Check className="h-3 w-3" />
            )}
            {edit.actionKind === "command" ? (isArabicUi ? "موافقة وتشغيل" : "Approve & Run") : (isArabicUi ? "موافقة وتطبيق" : "Approve & Apply")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function AgentChatPanel() {
  const { config, saveConfig } = useConfigStore();
  const refreshAllProviders = useLlmStore((s) => s.refreshAllProviders);
  const isArabicUi = config?.editor.chat_language === "ar";
  const { pendingAgentPrompt, clearPendingAgentPrompt, terminalHasError, activeTabId, openTabs, terminalOutputLines } = useWorkspaceStore();
  const todoTasks = useTodoStore((s) => s.tasks);
  const {
    mode,
    activeCustomModeId,
    setMode,
    setCustomAgentMode,
    permission,
    setPermission,
    messages,
    isStreaming,
    health,
    checkingHealth,
    refreshHealth,
    handleChunkEvent,
    handleAgentStepEvent,
    handleAgentEditEvent,
    applyProposedEdit,
    rejectProposedEdit,
    acknowledgeCreatorHighRisk,
    applyCreatorProposal,
    rollbackCreatorProposal,
    sendMessage,
    stopStreaming,
    compactionSnapshot,
    lastCompactionStats,
    lastReportedUsage,
    compactSession,
    undoCompaction,
    clearChat,
  } = useChatStore();

  const [draft, setDraft] = useState("");
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const pluginDisabledIds = usePluginStore((st) => st.disabledIds);
  const pluginEnabledOptionalIds = usePluginStore((st) => st.enabledOptionalIds);
  const pluginCustomMap = usePluginStore((st) => st.customPlugins);
  const getAllPlugins = usePluginStore((st) => st.getAllPlugins);
  const getEnabledPluginIds = usePluginStore((st) => st.getEnabledPluginIds);

  const pluginAgentModes = useMemo(
    () => collectAgentModeContributions(getAllPlugins(), getEnabledPluginIds()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pluginDisabledIds, pluginEnabledOptionalIds, pluginCustomMap]
  );

  const activeCustomMode = useMemo(
    () =>
      activeCustomModeId
        ? pluginAgentModes.find((m) => m.mode.id === activeCustomModeId) ?? null
        : null,
    [activeCustomModeId, pluginAgentModes]
  );

  const contextMetrics = useMemo(() => {
    const activeTab = openTabs.find((t) => t.id === activeTabId);
    const activeFileContent =
      activeTab && activeTab.kind !== "extension" ? activeTab.content : null;
    const recentTerm =
      terminalOutputLines.length > 0
        ? terminalOutputLines.slice(-30).join("\n")
        : null;
    const todosSummary =
      todoTasks.length > 0
        ? todoTasks.map((t) => `- [${t.status}] ${t.titleEn}: ${t.description}`).join("\n")
        : null;

    const activeModelName = (config?.llm.model ?? health?.model ?? "").trim();
    const reportedContextWindowTokens =
      health?.activeContextLength ??
      (activeModelName && health?.modelContextLengths
        ? health.modelContextLengths[activeModelName] ?? null
        : null);

    return computeContextMetrics({
      messages,
      activeMode: mode,
      activeCustomModeId,
      provider: config?.llm.provider ?? health?.provider,
      model: config?.llm.model ?? health?.model,
      baseUrl: config?.llm.base_url,
      activeFileContent,
      terminalOutput: recentTerm,
      activeTodosText: todosSummary,
      customModePrompt: activeCustomMode?.mode.systemPrompt ?? null,
      reportedContextWindowTokens,
      lastReportedUsage,
    });
  }, [
    messages,
    mode,
    activeCustomModeId,
    config?.llm.provider,
    config?.llm.model,
    config?.llm.base_url,
    health?.provider,
    health?.model,
    health?.activeContextLength,
    health?.modelContextLengths,
    lastReportedUsage,
    openTabs,
    activeTabId,
    terminalOutputLines,
    todoTasks,
    activeCustomMode?.mode.systemPrompt,
  ]);

  // Auto-fallback to Mentor if the currently selected custom agent plug-in is disabled/unplugged
  useEffect(() => {
    if (activeCustomModeId && !activeCustomMode) {
      setMode("mentor");
    }
  }, [activeCustomModeId, activeCustomMode, setMode]);
  const [permMenuOpen, setPermMenuOpen] = useState(false);
  const [modeMenuStyle, setModeMenuStyle] = useState<ViewportPopoverStyle | null>(null);
  const [permMenuStyle, setPermMenuStyle] = useState<ViewportPopoverStyle | null>(null);
  const [fullAccessModalOpen, setFullAccessModalOpen] = useState(false);
  const [fullAccessChecked, setFullAccessChecked] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const isAtBottomRef = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modeMenuRef = useRef<HTMLDivElement | null>(null);
  const modeMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const permMenuRef = useRef<HTMLDivElement | null>(null);
  const permMenuPortalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!modeMenuOpen) return;
    const updatePosition = () => {
      const rect = modeMenuRef.current?.getBoundingClientRect();
      if (!rect) return;
      setModeMenuStyle(
        computePopoverPosition({
          anchorRect: rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          popoverWidth: 248,
          preferredSide: "up",
          preferredAlign: "end",
          maxHeightCap: 340,
        })
      );
    };
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !modeMenuRef.current?.contains(target) &&
        !modeMenuPortalRef.current?.contains(target)
      ) {
        setModeMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModeMenuOpen(false);
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [modeMenuOpen]);

  useEffect(() => {
    if (!permMenuOpen) return;
    const updatePosition = () => {
      const rect = permMenuRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPermMenuStyle(
        computePopoverPosition({
          anchorRect: rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          popoverWidth: 232,
          preferredSide: "up",
          preferredAlign: "end",
          maxHeightCap: 300,
        })
      );
    };
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !permMenuRef.current?.contains(target) &&
        !permMenuPortalRef.current?.contains(target)
      ) {
        setPermMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPermMenuOpen(false);
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [permMenuOpen]);

  useEffect(() => {
    if (!fullAccessModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFullAccessModalOpen(false);
        setFullAccessChecked(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [fullAccessModalOpen]);

  const handleSelectPermission = (next: AgentPermission) => {
    setPermMenuOpen(false);
    if (next === "full_access" && permission !== "full_access") {
      setFullAccessChecked(false);
      setFullAccessModalOpen(true);
      return;
    }
    setPermission(next);
  };

  // Subscribe to backend streaming chunks, Coder Mode tool steps/edits, and check health once
  useEffect(() => {
    let unlistenChunk: (() => void) | null = null;
    let unlistenStep: (() => void) | null = null;
    let unlistenEdit: (() => void) | null = null;
    void onLlmChunk((ev) => handleChunkEvent(ev)).then((fn) => {
      unlistenChunk = fn;
    });
    void onAgentStep((ev) => handleAgentStepEvent(ev)).then((fn) => {
      unlistenStep = fn;
    });
    void onAgentEdit((ev) => handleAgentEditEvent(ev)).then((fn) => {
      unlistenEdit = fn;
    });
    void refreshHealth();
    return () => {
      if (unlistenChunk) unlistenChunk();
      if (unlistenStep) unlistenStep();
      if (unlistenEdit) unlistenEdit();
    };
  }, [handleChunkEvent, handleAgentStepEvent, handleAgentEditEvent, refreshHealth]);

  // Focus textarea when user triggers right-click "اسأل الوكيل"
  useEffect(() => {
    if (pendingAgentPrompt) {
      inputRef.current?.focus();
    }
  }, [pendingAgentPrompt]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distanceFromBottom <= 36;
    isAtBottomRef.current = atBottom;
    setShowScrollButton(!atBottom);
  }, []);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    isAtBottomRef.current = true;
    setShowScrollButton(false);
  }, []);

  // Free scrolling during streaming: only auto-follow if the user is already at the bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (isAtBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  const handleSubmit = async () => {
    const text = draft.trim();
    if (!text || isStreaming) return;
    setDraft("");
    isAtBottomRef.current = true;
    setShowScrollButton(false);
    await sendMessage(text);
  };

  const draftDir = draft.trim() ? detectTextDirection(draft) : isArabicUi ? "rtl" : "ltr";

  return (
    <div className="relative flex h-full min-w-0 flex-col overflow-hidden">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <div className="flex items-center gap-1.5">
          <MessageSquare className="h-3.5 w-3.5 text-primary" />
          <span className="text-xs font-medium text-foreground">Agent Chat</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={`ml-1 inline-block h-2 w-2 rounded-full ${
                  health?.reachable
                    ? "bg-foreground/90"
                    : health
                    ? "bg-muted-foreground/60"
                    : "bg-muted-foreground/40"
                }`}
              />
            </TooltipTrigger>
            <TooltipContent>
              {health?.reachable
                ? `Connected: ${health.provider} (${health.model})`
                : health?.error ?? "Checking Ollama status..."}
            </TooltipContent>
          </Tooltip>
        </div>

        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                disabled={checkingHealth}
                onClick={() => void refreshHealth()}
              >
                <RefreshCw
                  className={`h-3 w-3 ${checkingHealth ? "animate-spin" : ""}`}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Check Ollama connection</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                disabled={messages.length === 0 || isStreaming}
                onClick={clearChat}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clear chat</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Messages area with free scrolling + floating shadcn/ui Scroll-to-Bottom button */}
      <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-3 space-y-3"
      >
        {messages.length === 0 && (
          <div
            data-testid="agent-welcome-banner"
            dir={isArabicUi ? "rtl" : "ltr"}
            lang={isArabicUi ? "ar" : "en"}
            className="rounded-lg border border-border/60 bg-background/50 p-3 text-[13px] leading-relaxed text-muted-foreground space-y-2"
          >
            {activeCustomMode ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground">
                    {activeCustomMode.mode.name}
                  </p>
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    {activeCustomMode.mode.supportsSubAgents ? "Sub-Agents Plug-in" : "Agent Plug-in"}
                  </span>
                </div>
                <p>{activeCustomMode.mode.description}</p>
                {activeCustomMode.mode.subAgents && activeCustomMode.mode.subAgents.length > 0 && (
                  <div
                    data-testid="active-subagent-roster"
                    className="flex flex-wrap gap-1.5 pt-1"
                  >
                    {activeCustomMode.mode.subAgents.map((sa) => (
                      <span
                        key={sa.id}
                        className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-secondary/60 px-2 py-0.5 text-[10px] font-medium text-foreground"
                      >
                        <span>{sa.name}</span>
                        <span className="text-muted-foreground">({sa.permissionScope ?? "read_only"})</span>
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : mode === "creator" ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-foreground">
                    {isArabicUi
                      ? "وضع المُنشئ (Creator Mode) — بناء الإضافات والثيمات بأمان"
                      : "Buz Creator Mode — Safe Extension, Theme & Agent Architect"}
                  </p>
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    6-Stage Hot-Reload
                  </span>
                </div>
                <p>
                  {isArabicUi
                    ? "اطلب بناء ثيم مخصص، أو زر إضافة، أو نمط وكيل جديد بـ Sub-Agents. يعمل التعديل عبر 6 مراحل تحميل فوري ذرّي مع حماية كاملة للنواة وتراجع بنقرة واحدة."
                    : "Describe a custom theme, UI toolbar plug-in, or new Agent + Sub-Agents mode. Every change runs through 6-stage atomic hot-reload with core protection and 1-click rollback."}
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-foreground">
                  {isArabicUi
                    ? "أهلا بك في Buz — المرشد الذكي بدون طيار آلي"
                    : "Welcome to Buz — Anti-Autopilot AI Mentor"}
                </p>
                <p>
                  {isArabicUi ? (
                    <>
                      اسألني بالعربي أو الإنجليزي عن فكرة أو خطأ أو مراجعة كودك، أو اضغط كليك يمين داخل المحرر واختر{" "}
                      <span className="text-primary font-medium">&quot;اسأل الوكيل&quot;</span>.
                    </>
                  ) : (
                    <>
                      Ask in English or Arabic about a concept, error, or code review, or right-click inside the editor and choose{" "}
                      <span className="text-primary font-medium">&quot;Ask Agent&quot;</span>.
                    </>
                  )}
                </p>
              </>
            )}
          </div>
        )}

        {messages.map((msg) => {
          const dir = detectTextDirection(msg.content || (isArabicUi ? "ع" : "a"));
          const isUser = msg.role === "user";

          return (
            <div
              key={msg.id}
              className={`flex w-full min-w-0 flex-col gap-1 ${
                isUser ? "items-end" : "items-start"
              }`}
            >
              {!isUser && msg.isCompactionCheckpoint && (
                <div
                  data-testid="compaction-checkpoint-badge"
                  className="inline-flex items-center gap-1.5 rounded-md border border-border/80 bg-secondary/60 px-2 py-0.5 text-[10px] font-medium text-foreground/90"
                >
                  <span>
                    {isArabicUi ? "نقطة حفظ مضغوطة" : "Compacted Checkpoint"}
                  </span>
                  {msg.compactionStats && (
                    <span className="font-mono opacity-85">
                      · -{formatTokenCount(msg.compactionStats.savedTokens)} ({msg.compactionStats.savedPercent}%)
                    </span>
                  )}
                </div>
              )}

              {!isUser &&
                ((msg.toolSteps && msg.toolSteps.length > 0) ||
                  (msg.isStreaming && msg.mode === "coder")) && (
                  <AgentActivityTimeline
                    steps={msg.toolSteps ?? []}
                    isStreaming={Boolean(msg.isStreaming)}
                    isArabicUi={isArabicUi}
                  />
                )}

              {!isUser && msg.subAgentRuns && msg.subAgentRuns.length > 0 && (
                <div
                  data-testid="subagent-runs-list"
                  className="w-full space-y-1.5 rounded-lg border border-border/70 bg-background/70 p-2.5"
                >
                  <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <span>Sub-Agent Delegation ({msg.subAgentRuns.length})</span>
                    {msg.customModeName && (
                      <span className="text-primary">{msg.customModeName}</span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {msg.subAgentRuns.map((sa: SubAgentRunRecord) => {
                      const SaIcon = resolveContributionIcon(sa.icon || "layers");
                      return (
                        <div
                          key={sa.id}
                          data-testid={`subagent-run-card-${sa.roleId}`}
                          className="rounded-md border border-border/60 bg-secondary/40 px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-medium text-foreground">
                              <SaIcon className="h-3 w-3 shrink-0 text-primary" />
                              <span>{sa.name}</span>
                            </span>
                            <span className="flex items-center gap-1.5 text-[10px]">
                              <span className="rounded bg-background/80 px-1.5 py-0.5 font-mono text-muted-foreground">
                                {sa.permissionScope}
                              </span>
                              <span className="font-medium text-emerald-500">Done</span>
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                            {sa.summary}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {!isUser && msg.creatorProposals && msg.creatorProposals.length > 0 && (
                <div className="flex w-full min-w-0 flex-col gap-2">
                  {msg.creatorProposals.map((rec) => (
                    <CreatorProposalCard
                      key={rec.proposal.id}
                      record={rec}
                      onConfirmStep1={() =>
                        acknowledgeCreatorHighRisk(msg.id, rec.proposal.id)
                      }
                      onApply={() => void applyCreatorProposal(msg.id, rec.proposal.id)}
                      onRollback={() =>
                        void rollbackCreatorProposal(msg.id, rec.proposal.id)
                      }
                    />
                  ))}
                </div>
              )}

              {!isUser && msg.proposedEdits && msg.proposedEdits.length > 0 && (
                <div className="flex w-full min-w-0 flex-col gap-2">
                  {msg.proposedEdits.map((edit) => (
                    <CoderApprovalCard
                      key={edit.id}
                      edit={edit}
                      isArabicUi={isArabicUi}
                      onApprove={() => void applyProposedEdit(msg.id, edit.id)}
                      onReject={() => void rejectProposedEdit(msg.id, edit.id)}
                    />
                  ))}
                </div>
              )}

              {(isUser ||
                msg.content.trim().length > 0 ||
                (msg.isStreaming && msg.mode !== "coder")) && (
                <div
                  dir={dir}
                  lang={dir === "rtl" ? "ar" : "en"}
                  className={`max-w-full min-w-0 overflow-hidden rounded-xl px-3 py-2 text-[13px] leading-relaxed break-words [overflow-wrap:anywhere] ${
                    isUser
                      ? "bg-primary/15 text-foreground border border-primary/25"
                      : "bg-secondary/70 text-foreground border border-border/60"
                  }`}
                >
                  <MarkdownMessage
                    content={msg.content}
                    isStreaming={Boolean(msg.isStreaming)}
                    defaultDir={dir}
                  />
                </div>
              )}

              {!isUser && msg.todoNotice && (
                <div
                  data-testid="chat-todo-sync-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400"
                >
                  <CheckCircle2 className="h-3 w-3 shrink-0" />
                  <span>{msg.todoNotice}</span>
                </div>
              )}

              {msg.error && (
                <div className="max-w-[92%] rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                  {msg.error}
                </div>
              )}

              {!isUser && msg.contextFiles.length > 0 && (
                <span className="px-1 font-mono text-[10px] text-muted-foreground/80">
                  Context: {msg.contextFiles.join(", ")}
                </span>
              )}
            </div>
          );
        })}
      </div>

      {/* Floating Scroll-to-Bottom Button (shadcn/ui Button, always above Quick Actions) */}
      {showScrollButton && (
        <div className="pointer-events-none absolute bottom-3 inset-x-0 flex justify-center z-20">
          <Button
            size="sm"
            variant="secondary"
            data-testid="chat-scroll-to-bottom-btn"
            onClick={scrollToBottom}
            className="pointer-events-auto h-7 rounded-full border border-border/80 bg-secondary/95 px-2.5 text-[11px] text-foreground shadow-lg backdrop-blur hover:bg-accent gap-1"
            aria-label="Scroll to bottom"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            <span>{isArabicUi ? "لآخر رسالة" : "Latest"}</span>
          </Button>
        </div>
      )}
      </div>

      {/* Ask Agent Context Preview Card */}
      {pendingAgentPrompt && (
        <div className="mx-2.5 mb-1.5 rounded-lg border border-primary/40 bg-primary/5 p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-primary">
              <Sparkles className="h-3 w-3" />
              {isArabicUi ? 'سياق "اسأل الوكيل" مرفق' : '"Ask Agent" context attached'}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-5 w-5"
              onClick={clearPendingAgentPrompt}
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1 font-mono text-[10px] text-muted-foreground">
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              {pendingAgentPrompt.fileName}
            </Badge>
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              Ln {pendingAgentPrompt.line}, Col {pendingAgentPrompt.col}
            </Badge>
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
              {pendingAgentPrompt.language}
            </Badge>
          </div>
        </div>
      )}

      {/* Post-Compaction Savings Notice (shown only right after compaction) */}
      {lastCompactionStats && compactionSnapshot && (
        <div
          data-testid="compaction-savings-banner"
          dir={isArabicUi ? "rtl" : "ltr"}
          className="mx-2 mb-1 flex items-center justify-between gap-2 rounded-md border border-border/80 bg-secondary/50 px-2 py-1 text-[10.5px] text-foreground/90"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {isArabicUi
                ? `تم ضغط ${lastCompactionStats.compactedMessageCount} رسائل — توفير ${formatTokenCount(lastCompactionStats.savedTokens)} توكن (${lastCompactionStats.savedPercent}%)`
                : `Compacted ${lastCompactionStats.compactedMessageCount} msgs — saved ${formatTokenCount(lastCompactionStats.savedTokens)} tokens (${lastCompactionStats.savedPercent}%)`}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <span className="font-mono text-[10px] opacity-80">
              {lastCompactionStats.preservedFilesCount} {isArabicUi ? "ملف" : "files"}
            </span>
            <button
              type="button"
              data-testid="undo-compaction-btn"
              disabled={isStreaming}
              onClick={() => undoCompaction()}
              className="inline-flex h-5 items-center gap-1 rounded border border-border bg-background/80 px-1.5 text-[10px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-40"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              <span>{isArabicUi ? "تراجع" : "Undo"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Actions + Right-Aligned Circular Context Gauge & Compact Controls */}
      <div className="relative shrink-0 flex items-center justify-between gap-1.5 border-t border-border/60 bg-card/30 px-2 py-1.5">
      <div
        data-testid="chat-quick-actions"
        className="no-scrollbar min-w-0 flex-1 flex flex-nowrap items-center gap-1 overflow-x-auto"
      >
        {activeCustomMode && activeCustomMode.mode.quickActions && activeCustomMode.mode.quickActions.length > 0 ? (
          activeCustomMode.mode.quickActions.map((qa, qaIdx) => (
            <button
              key={qa.label}
              type="button"
              data-testid={`custom-agent-quick-action-${qaIdx}`}
              disabled={isStreaming}
              onClick={() => void sendMessage(qa.prompt)}
              className="flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-border/70 bg-secondary/40 px-2 py-1 text-[11px] text-foreground/90 transition-colors hover:bg-secondary disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3 text-primary" />
              <span>{qa.label}</span>
            </button>
          ))
        ) : mode === "creator" ? (
          <>
            {[
              {
                id: "theme",
                label: isArabicUi ? "بناء ثيم مخصص" : "Build Theme",
                prompt: "Build a warm desert gold dark theme following the Buz Theme Contract",
              },
              {
                id: "plugin",
                label: isArabicUi ? "إضافة زر شريط" : "Build UI Plug-in",
                prompt: "Create a Focus Timer toolbar plug-in with a header button",
              },
              {
                id: "agent",
                label: isArabicUi ? "بناء وكيل + Sub-Agents" : "Build Custom Agent",
                prompt: "Build a Performance Profiler custom agent mode with 2 sub-agents",
              },
              {
                id: "overhaul",
                label: isArabicUi ? "تعديل UI كامل (خطوتان)" : "Full UI Overhaul",
                prompt: "Redesign the full UI layout with high-contrast midnight neon theme and rounded geometry",
              },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`creator-quick-action-${item.id}`}
                disabled={isStreaming}
                onClick={() => void sendMessage(item.prompt)}
                className="flex shrink-0 whitespace-nowrap items-center gap-1.5 rounded-md border border-border/70 bg-secondary/40 px-2 py-1 text-[11px] text-foreground/90 transition-colors hover:bg-secondary disabled:opacity-50"
              >
                <Wand2 className="h-3 w-3 text-primary" />
                <span>{item.label}</span>
              </button>
            ))}
          </>
        ) : mode === "coder" ? (
          <>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() =>
                void sendMessage(
                  isArabicUi
                    ? "اعرض خريطة المشروع والملفات والرموز الرئيسية داخل مجلد العمل."
                    : "Map this project's key files and symbols inside the workspace."
                )
              }
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-border/70 bg-secondary/40 px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 transition-colors"
            >
              <FileSearch className="h-3 w-3" />
              <span>{isArabicUi ? "خريطة المشروع" : "Map Project"}</span>
            </button>
            <button
              type="button"
              disabled={isStreaming || !activeTabId}
              onClick={() =>
                void sendMessage(
                  isArabicUi
                    ? "افحص الملف المفتوح حالياً واكتشف أي أخطاء أو تحسينات مقترحة."
                    : "Inspect the currently open file for bugs or concrete improvements."
                )
              }
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-border/70 bg-secondary/40 px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 transition-colors"
            >
              <Code2 className="h-3 w-3" />
              <span>{isArabicUi ? "فحص الملف" : "Inspect File"}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={isStreaming || !activeTabId}
              onClick={() =>
                void sendMessage(
                  isArabicUi
                    ? "راجع الكود الحالي في المحرر وتحقق من تقدمي في المهام الذرية."
                    : "Review my current code in the editor and check my progress against the active Atomic To-Do steps."
                )
              }
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-border/70 bg-secondary/40 px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 transition-colors"
            >
              <FileSearch className="h-3 w-3" />
              <span>{isArabicUi ? "راجع كودي" : "Review My Code"}</span>
            </button>
            <button
              type="button"
              disabled={isStreaming}
              onClick={() =>
                void sendMessage(
                  isArabicUi
                    ? "أعطني تلميحاً صغيراً للخطوة الحالية بدون كتابة الحل الكامل."
                    : "Give me a small hint or syntax pattern for the current step without giving away the full solution."
                )
              }
              className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-border/70 bg-secondary/40 px-1.5 py-1 text-[10px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40 transition-colors"
            >
              <Lightbulb className="h-3 w-3" />
              <span>{isArabicUi ? "تلميح" : "Give Hint"}</span>
            </button>
          </>
        )}
        {terminalHasError && (
          <button
            type="button"
            disabled={isStreaming}
            onClick={() =>
              void sendMessage(
                isArabicUi
                  ? "اشرح لي آخر خطأ ظهر في الطرفية وكيف أصلحه."
                  : "Explain the latest error from my terminal output and guide me on how to fix it."
              )
            }
            className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[10.5px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 transition-colors"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>{isArabicUi ? "اشرح الخطأ" : "Explain Error"}</span>
          </button>
        )}
      </div>

      <ContextMeterBar
        metrics={contextMetrics}
        isStreaming={isStreaming}
        isArabicUi={isArabicUi}
        hasUndoSnapshot={Boolean(compactionSnapshot)}
        lastStats={lastCompactionStats}
        onCompact={(focusNote) => {
          compactSession(focusNote);
        }}
      />
      </div>

      {/* Input Area */}
      <div className="shrink-0 px-2.5 pb-2.5 pt-1 bg-card/50">
        <InputGroup>
          <Textarea
            ref={inputRef}
            dir={draftDir}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              activeCustomMode
                ? isArabicUi
                  ? `اسأل ${activeCustomMode.mode.name}...`
                  : `Ask ${activeCustomMode.mode.name}...`
                : mode === "creator"
                ? isArabicUi
                  ? "صف ثيماً أو إضافة واجهة أو وكيلاً مخصصاً لبنائه فوراً..."
                  : "Describe a theme, UI plug-in, or custom agent to build..."
                : mode === "coder"
                ? isArabicUi
                  ? "اطلب تعديلاً أو ميزة داخل هذا المشروع..."
                  : "Ask Buz Coder to inspect or edit this project..."
                : isArabicUi
                ? "اسأل Buz أو اطلب مراجعة منطق كودك..."
                : "Ask Buz or request a code logic review..."
            }
            className="min-h-[42px] max-h-[110px] resize-none border-0 bg-transparent px-2.5 py-1.5 text-xs shadow-none focus-visible:ring-0 focus:placeholder:text-transparent"
          />
          <InputGroupFooter className="buz-chat-footer px-2 py-1.5 min-w-0">
            <div className="buz-chat-footer-inner flex w-full min-w-0 items-center justify-between gap-1.5">
              <ModelPickerPopover
                className="buz-chat-model-slot min-w-[96px] flex-1 max-w-[180px]"
                providers={config?.llm.providers ?? []}
                activeProviderId={config?.llm.active_provider_id}
                activeProviderPreset={config?.llm.provider ?? "ollama"}
                activeModel={config?.llm.model ?? ""}
                align="up"
                compact
                placeholder="Select model..."
                testId="chat-model-picker"
                onRefresh={() => {
                  if (config?.llm.providers?.length) {
                    void refreshAllProviders(config.llm.providers);
                  }
                }}
                onSelect={(entry) => {
                  if (!config) return;
                  void saveConfig({
                    ...config,
                    llm: {
                      ...config.llm,
                      active_provider_id: entry.providerId,
                      provider: entry.providerPreset,
                      base_url: entry.providerBaseUrl,
                      model: entry.model,
                    },
                  });
                }}
              />

              <div className="buz-chat-actions-row flex shrink-0 items-center gap-1.5">
              <div className="flex shrink-0 items-center gap-1.5">
              {/* Compact Mode Dropdown immediately to the right of Model Picker */}
              <div ref={modeMenuRef} className="relative shrink-0">
                <button
                  type="button"
                  data-testid="agent-mode-switcher"
                  disabled={isStreaming}
                  onClick={() => setModeMenuOpen((v) => !v)}
                  className="flex h-6 items-center justify-between gap-1.5 rounded-md border border-border/80 bg-background px-2 text-[11px] text-foreground transition-colors hover:bg-secondary/50 focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
                  aria-haspopup="listbox"
                  aria-expanded={modeMenuOpen}
                >
                  <span className="flex items-center gap-1">
                    {activeCustomMode ? (
                      (() => {
                        const ModeIcon = resolveContributionIcon(activeCustomMode.mode.icon || "sparkles");
                        return <ModeIcon className="h-3 w-3 shrink-0 text-primary" />;
                      })()
                    ) : mode === "creator" ? (
                      <Wand2 className="h-3 w-3 shrink-0 text-primary" />
                    ) : mode === "coder" ? (
                      <Code2 className="h-3 w-3 shrink-0 text-foreground/85" />
                    ) : (
                      <GraduationCap className="h-3 w-3 shrink-0 text-foreground/85" />
                    )}
                    <span className="max-w-[92px] truncate font-medium">
                      {activeCustomMode
                        ? activeCustomMode.mode.shortName || activeCustomMode.mode.name
                        : mode === "creator"
                        ? isArabicUi
                          ? "المُنشئ"
                          : "Creator"
                        : mode === "coder"
                        ? isArabicUi
                          ? "مبرمج"
                          : "Coder"
                        : isArabicUi
                        ? "مرشد"
                        : "Mentor"}
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 shrink-0 text-muted-foreground transition-transform ${
                      modeMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {modeMenuOpen &&
                  createPortal(
                    <div
                      ref={modeMenuPortalRef}
                      data-testid="agent-mode-menu"
                      role="listbox"
                      dir={isArabicUi ? "rtl" : "ltr"}
                      style={modeMenuStyle ?? undefined}
                      className="fixed z-[65] w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-2xl"
                    >
                      <button
                        type="button"
                        role="option"
                        aria-selected={!activeCustomMode && mode === "mentor"}
                        onClick={() => {
                          setMode("mentor");
                          setModeMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                          !activeCustomMode && mode === "mentor" ? "bg-secondary/60 text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <GraduationCap className="h-3.5 w-3.5 shrink-0 text-foreground/85" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] font-medium text-foreground">
                              {isArabicUi ? "المرشد (Mentor)" : "Mentor"}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {isArabicUi ? "إرشاد تعليمي — قراءة فقط" : "Anti-Autopilot guidance"}
                            </span>
                          </span>
                        </span>
                        {!activeCustomMode && mode === "mentor" && <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />}
                      </button>

                      <button
                        type="button"
                        role="option"
                        aria-selected={!activeCustomMode && mode === "coder"}
                        onClick={() => {
                          setMode("coder");
                          setModeMenuOpen(false);
                        }}
                        className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                          !activeCustomMode && mode === "coder" ? "bg-secondary/60 text-foreground" : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Code2 className="h-3.5 w-3.5 shrink-0 text-foreground/85" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] font-medium text-foreground">
                              {isArabicUi ? "الوكيل البرمجي (Coder)" : "Coder"}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {isArabicUi ? "تعديل ملفات المشروع بموافقتك" : "Project-scoped edits + Diff"}
                            </span>
                          </span>
                        </span>
                        {!activeCustomMode && mode === "coder" && <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />}
                      </button>

                      <button
                        type="button"
                        role="option"
                        data-testid="agent-mode-option-creator"
                        aria-selected={!activeCustomMode && mode === "creator"}
                        onClick={() => {
                          setMode("creator");
                          setModeMenuOpen(false);
                        }}
                        className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                          !activeCustomMode && mode === "creator"
                            ? "bg-secondary/60 text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Wand2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                          <span className="flex min-w-0 flex-col">
                            <span className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                              <span>{isArabicUi ? "المُنشئ (Creator)" : "Creator"}</span>
                              <span className="rounded bg-primary/15 px-1 py-0.2 text-[9px] font-medium text-primary">
                                Hot-Reload
                              </span>
                            </span>
                            <span className="truncate text-[10px] text-muted-foreground">
                              {isArabicUi
                                ? "بناء الإضافات والثيمات والوكلاء بأمان"
                                : "Build themes, plug-ins & agents safely"}
                            </span>
                          </span>
                        </span>
                        {!activeCustomMode && mode === "creator" && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                        )}
                      </button>

                      {pluginAgentModes.length > 0 && (
                        <div className="mt-1 border-t border-border/60 pt-1">
                          <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Plug-in Agent Modes
                          </div>
                          {pluginAgentModes.map((entry) => {
                            const isSelected = activeCustomModeId === entry.mode.id;
                            const ModeIcon = resolveContributionIcon(entry.mode.icon || "sparkles");
                            return (
                              <button
                                key={entry.mode.id}
                                type="button"
                                role="option"
                                data-testid={`agent-mode-option-${entry.mode.id}`}
                                aria-selected={isSelected}
                                onClick={() => {
                                  setCustomAgentMode(entry.mode.id);
                                  setModeMenuOpen(false);
                                }}
                                className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                                  isSelected ? "bg-secondary/60 text-foreground" : "text-muted-foreground"
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <ModeIcon className="h-3.5 w-3.5 shrink-0 text-primary" />
                                  <span className="flex min-w-0 flex-col">
                                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                                      <span className="truncate">{entry.mode.name}</span>
                                      {entry.mode.supportsSubAgents && (
                                        <span className="shrink-0 rounded bg-primary/15 px-1 py-0.2 text-[9px] font-medium text-primary">
                                          Sub-Agents
                                        </span>
                                      )}
                                    </span>
                                    <span className="truncate text-[10px] text-muted-foreground">
                                      {entry.mode.description}
                                    </span>
                                  </span>
                                </span>
                                {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>,
                    document.body
                  )}
              </div>

              {/* Circular Workspace Permission Selector immediately to the right of Mode Switcher */}
              <div ref={permMenuRef} className="relative shrink-0">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-testid="agent-permission-switcher"
                      disabled={isStreaming}
                      onClick={() => {
                        setModeMenuOpen(false);
                        setPermMenuOpen((v) => !v);
                      }}
                      aria-haspopup="listbox"
                      aria-expanded={permMenuOpen}
                      aria-label={
                        isArabicUi ? "صلاحيات الوكيل داخل المشروع" : "Workspace Agent Permissions"
                      }
                      className={`flex h-6 w-6 items-center justify-center rounded-full border transition-colors focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50 ${
                        permission === "full_access"
                          ? "border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25"
                          : permission === "read_only"
                          ? "border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20"
                          : "border-border/80 bg-background text-foreground/85 hover:bg-secondary/60"
                      }`}
                    >
                      {permission === "full_access" ? (
                        <Zap className="h-3 w-3 shrink-0" />
                      ) : permission === "read_only" ? (
                        <Eye className="h-3 w-3 shrink-0" />
                      ) : (
                        <Wrench className="h-3 w-3 shrink-0" />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="text-[11px]">
                    {permission === "full_access"
                      ? isArabicUi
                        ? "صلاحية كاملة (داخل المشروع — تنفيذ تلقائي)"
                        : "Full Access (Workspace only — Auto-apply)"
                      : permission === "read_only"
                      ? isArabicUi
                        ? "قراءة فقط (داخل المشروع)"
                        : "Read Only (Workspace only)"
                      : isArabicUi
                      ? "قراءة وكتابة (داخل المشروع — بموافقتك)"
                      : "Read & Write (Workspace only — Ask approval)"}
                  </TooltipContent>
                </Tooltip>

                {permMenuOpen &&
                  createPortal(
                    <div
                      ref={permMenuPortalRef}
                      data-testid="agent-permission-menu"
                      role="listbox"
                      dir={isArabicUi ? "rtl" : "ltr"}
                      style={permMenuStyle ?? undefined}
                      className="fixed z-[65] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-2xl"
                    >
                      <div className="flex items-center justify-between gap-1.5 px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                        <span className="flex items-center gap-1.5">
                          <Shield className="h-3 w-3" />
                          <span>
                            {isArabicUi ? "صلاحيات المشروع" : "Workspace Access"}
                          </span>
                        </span>
                        {mode !== "coder" && (
                          <span className="rounded bg-accent px-1 py-0.5 text-[9px] normal-case text-muted-foreground">
                            {isArabicUi ? "لوضع المبرمج" : "Coder"}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        role="option"
                        data-testid="perm-option-read-only"
                        aria-selected={permission === "read_only"}
                        onClick={() => handleSelectPermission("read_only")}
                        className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                          permission === "read_only"
                            ? "bg-secondary/60 text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Eye className="h-3.5 w-3.5 shrink-0 text-sky-700 dark:text-sky-400" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] font-medium text-foreground">
                              {isArabicUi ? "قراءة فقط (Read Only)" : "Read Only"}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {isArabicUi
                                ? "قراءة وبحث داخل المشروع بدون تعديل"
                                : "Inspect & search workspace only"}
                            </span>
                          </span>
                        </span>
                        {permission === "read_only" && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-sky-700 dark:text-sky-400" />
                        )}
                      </button>

                      <button
                        type="button"
                        role="option"
                        data-testid="perm-option-read-write"
                        aria-selected={permission === "read_write"}
                        onClick={() => handleSelectPermission("read_write")}
                        className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-secondary/70 ${
                          permission === "read_write"
                            ? "bg-secondary/60 text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] font-medium text-foreground">
                              {isArabicUi ? "قراءة وكتابة (Read & Write)" : "Read & Write"}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {isArabicUi
                                ? "تعديل وأوامر داخل المشروع بموافقتك"
                                : "Edit & run in workspace with approval"}
                            </span>
                          </span>
                        </span>
                        {permission === "read_write" && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                        )}
                      </button>

                      <button
                        type="button"
                        role="option"
                        data-testid="perm-option-full-access"
                        aria-selected={permission === "full_access"}
                        onClick={() => handleSelectPermission("full_access")}
                        className={`mt-0.5 flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start transition-colors hover:bg-amber-500/15 ${
                          permission === "full_access"
                            ? "bg-amber-500/15 text-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Zap className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span className="flex min-w-0 flex-col">
                            <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                              {isArabicUi ? "صلاحية كاملة (Full Access)" : "Full Access"}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {isArabicUi
                                ? "تنفيذ وتعديل تلقائي داخل المشروع فقط"
                                : "Auto-apply edits & commands in workspace"}
                            </span>
                          </span>
                        </span>
                        {permission === "full_access" && (
                          <Check className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                        )}
                      </button>
                    </div>,
                    document.body
                  )}
              </div>
            </div>
            {isStreaming ? (
              <Button
                size="sm"
                variant="destructive"
                className="h-6 shrink-0 gap-1 px-2 text-[11px]"
                onClick={() => void stopStreaming()}
              >
                <Square className="h-2.5 w-2.5" />
                {isArabicUi ? "إيقاف" : "Stop"}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="default"
                className="h-6 shrink-0 gap-1 px-2.5 text-[11px]"
                disabled={!draft.trim()}
                onClick={() => void handleSubmit()}
              >
                <Send className="h-3 w-3" />
                {isArabicUi ? "إرسال" : "Send"}
              </Button>
            )}
            </div>
            </div>
          </InputGroupFooter>
        </InputGroup>
      </div>

      {/* Full Access Confirmation Popup Modal */}
      {fullAccessModalOpen && (
        <div
          data-testid="full-access-confirm-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[1px]"
          onClick={() => {
            setFullAccessModalOpen(false);
            setFullAccessChecked(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="full-access-modal-title"
            dir={isArabicUi ? "rtl" : "ltr"}
            className="w-full max-w-sm rounded-xl border border-amber-500/40 bg-popover p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                  <ShieldAlert className="h-4 w-4" />
                </span>
                <h3
                  id="full-access-modal-title"
                  className="text-xs font-semibold text-foreground"
                >
                  {isArabicUi
                    ? "تأكيد تفعيل الصلاحية الكاملة (Full Access)"
                    : "Enable Full Access (Workspace Only)?"}
                </h3>
              </div>
              <button
                type="button"
                data-testid="full-access-modal-close"
                aria-label="Close"
                onClick={() => {
                  setFullAccessModalOpen(false);
                  setFullAccessChecked(false);
                }}
                className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
              {isArabicUi
                ? "سيقوم الوكيل البرمجي بتعديل الملفات وتشغيل الأوامر تلقائياً دون انتظار موافقتك. تبقى جميع العمليات محصورة بصرامة داخل مجلد المشروع المفتوح فقط ولن تخرج خارجه."
                : "Buz Coder will automatically apply file edits and run workspace commands without pausing for approval. All actions remain strictly confined inside your opened project folder."}
            </p>

            <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-border/70 bg-secondary/70 p-2.5">
              <Checkbox
                data-testid="full-access-confirm-checkbox"
                checked={fullAccessChecked}
                onCheckedChange={(checked) => setFullAccessChecked(checked === true)}
                className="mt-0.5"
              />
              <span className="text-[11px] leading-snug text-foreground">
                {isArabicUi
                  ? "أفهم ذلك وأوافق على تخطي التأكيد التلقائي للتعديلات والأوامر داخل هذا المشروع."
                  : "I understand and approve automatic edits and commands inside this workspace."}
              </span>
            </label>

            <div className="mt-3.5 flex items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="full-access-cancel-btn"
                className="h-7 px-3 text-xs"
                onClick={() => {
                  setFullAccessModalOpen(false);
                  setFullAccessChecked(false);
                }}
              >
                {isArabicUi ? "إلغاء" : "Cancel"}
              </Button>
              <Button
                type="button"
                size="sm"
                data-testid="full-access-apply-btn"
                disabled={!fullAccessChecked}
                className="h-7 bg-amber-500 px-3 text-xs font-medium text-black hover:bg-amber-400 disabled:opacity-40"
                onClick={() => {
                  setPermission("full_access");
                  setFullAccessModalOpen(false);
                  setFullAccessChecked(false);
                }}
              >
                {isArabicUi ? "تأكيد وتفعيل" : "Confirm & Apply"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
