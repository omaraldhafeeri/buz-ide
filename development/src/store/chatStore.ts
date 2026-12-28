import { create } from "zustand";
import {
  AgentEditEvent,
  AgentMode,
  AgentPermission,
  AgentStepEvent,
  cancelChatStream,
  resolveAgentEdit,
  ChatContextPayload,
  checkLlmHealth,
  LlmChunkEvent,
  LlmHealthResponse,
  LlmUsage,
  ProposedEdit,
  sendChatStream,
  WireChatMessage,
} from "@/lib/llm";
import { detectLanguage, extractSurroundingSnippet } from "@/lib/editorLanguages";
import { isTauriRuntime } from "@/lib/config";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { useGitStore } from "@/store/gitStore";
import { toSafeRelativeWorkspacePath } from "@/lib/workspace";
import { useTodoStore } from "@/store/todoStore";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { stripAndExtractMentorActions } from "@/lib/mentorActions";
import {
  buildSubAgentExecutionPlan,
  collectAgentModeContributions,
  SubAgentRunRecord,
  wrapPromptForCustomAgentMode,
} from "@/lib/agentPlugins";
import { usePluginStore } from "@/store/pluginStore";
import { useThemeStore } from "@/store/themeStore";
import {
  isCreatorConversationalPrompt,
  rollbackCreatorHotReload,
  runCreatorSixStageHotReload,
  synthesizeCreatorProposalFromPrompt,
  type CreatorProposalRecord,
  type CreatorRuntimeBridge,
} from "@/lib/creatorMode";
import {
  buildCreatorRepairPrompt,
  buildCreatorUserEnvelope,
  detectCoreModificationRequest,
  extractCreatorProposalsRobust,
  MAX_CREATOR_REPAIR_ATTEMPTS,
  preValidateCreatorProposal,
  type CreatorLiveRuntimeSnapshot,
} from "@/lib/creatorLiveLlm";
import {
  compactChatMessages,
  type CompactionStats,
} from "@/lib/contextCompaction";

export interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  contextFiles: string[];
  createdAt: number;
  mode?: AgentMode;
  isStreaming?: boolean;
  todoNotice?: string | null;
  error?: string | null;
  customModeId?: string | null;
  customModeName?: string | null;
  subAgentRuns?: SubAgentRunRecord[];
  creatorProposals?: CreatorProposalRecord[];
  toolSteps?: AgentStepEvent[];
  proposedEdits?: ProposedEdit[];
  isCompactionCheckpoint?: boolean;
  compactionStats?: CompactionStats;
}

export interface ReportedUsageRecord {
  usage: LlmUsage;
  mode: AgentMode;
  customModeId: string | null;
  model: string;
  messageCountAtReport: number;
  recordedAt: number;
}

interface ChatState {
  mode: AgentMode;
  activeCustomModeId: string | null;
  permission: AgentPermission;
  messages: UiChatMessage[];
  isStreaming: boolean;
  activeRequestId: string | null;
  health: LlmHealthResponse | null;
  checkingHealth: boolean;
  compactionSnapshot: UiChatMessage[] | null;
  lastCompactionStats: CompactionStats | null;
  lastReportedUsage: ReportedUsageRecord | null;

  setMode: (mode: AgentMode) => void;
  setCustomAgentMode: (modeId: string | null) => void;
  setPermission: (permission: AgentPermission) => void;
  refreshHealth: () => Promise<void>;
  handleChunkEvent: (ev: LlmChunkEvent) => void;
  handleAgentStepEvent: (ev: AgentStepEvent) => void;
  handleAgentEditEvent: (ev: AgentEditEvent) => void;
  applyProposedEdit: (messageId: string, editId: string) => Promise<void>;
  rejectProposedEdit: (messageId: string, editId: string) => Promise<void>;
  acknowledgeCreatorHighRisk: (messageId: string, proposalId: string) => void;
  applyCreatorProposal: (messageId: string, proposalId: string) => Promise<void>;
  rollbackCreatorProposal: (messageId: string, proposalId: string) => Promise<void>;
  sendMessage: (text: string) => Promise<void>;
  stopStreaming: () => Promise<void>;
  compactSession: (focusNote?: string) => CompactionStats | null;
  undoCompaction: () => boolean;
  clearChat: () => void;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

interface CreatorRepairTracker {
  originalPrompt: string;
  wireHistory: WireChatMessage[];
  context: ChatContextPayload | null;
  attempt: number;
  seenFailureSignatures: Set<string>;
  modelLabel?: string;
  initialExplanation?: string;
}

const creatorRepairTrackers = new Map<string, CreatorRepairTracker>();

function captureCreatorRuntimeSnapshot(
  health: LlmHealthResponse | null
): CreatorLiveRuntimeSnapshot {
  const themeState = useThemeStore.getState();
  const pluginState = usePluginStore.getState();
  const activeTheme = themeState.activeTheme;
  const customThemes = Object.values(themeState.customThemes).map((t) => ({
    id: t.id,
    name: t.name,
    appearance: t.appearance,
  }));
  const customPlugins = Object.values(pluginState.customPlugins).map((pl) => ({
    id: pl.id,
    name: pl.name,
    category: pl.category,
  }));
  const modelLabel =
    health?.model && health.model !== "unknown"
      ? `${health.provider}/${health.model}`
      : undefined;

  return {
    activeThemeId: activeTheme.id,
    activeThemeName: activeTheme.name,
    activeThemeAppearance: activeTheme.appearance,
    customThemes,
    customPlugins,
    enabledPluginIds: Array.from(pluginState.getEnabledPluginIds()),
    modelLabel,
  };
}

function makeCreatorRuntimeBridge(
  getChatState: () => ChatState
): CreatorRuntimeBridge {
  return {
    getActiveThemeId: () => useThemeStore.getState().activeThemeId,
    getActiveCustomModeId: () => getChatState().activeCustomModeId,
    getParentPermission: () => getChatState().permission,
    installAndActivateTheme: async (raw) => {
      const res = await useThemeStore.getState().installCustomTheme(raw, true);
      return {
        ok: res.ok,
        errors: res.errors,
        themeId: res.theme?.id,
      };
    },
    deleteThemeAndRestore: async (themeId, restoreThemeId) => {
      await useThemeStore.getState().deleteCustomTheme(themeId);
      await useThemeStore.getState().setActiveTheme(restoreThemeId);
    },
    installPlugin: async (raw) => {
      const res = await usePluginStore.getState().installCustomPlugin(raw);
      return {
        ok: res.ok,
        errors: res.errors,
        pluginId: res.plugin?.id,
      };
    },
    deletePlugin: async (pluginId) => {
      await usePluginStore.getState().deleteCustomPlugin(pluginId);
    },
    activateCustomAgentMode: (modeId) => {
      getChatState().setCustomAgentMode(modeId);
    },
    showNotice: (title, text) => {
      usePluginStore.getState().showNotice(title, text);
    },
  };
}

export const useChatStore = create<ChatState>((set, get) => ({
  mode: "mentor",
  activeCustomModeId: null,
  permission: "read_write",
  messages: [],
  isStreaming: false,
  activeRequestId: null,
  health: null,
  checkingHealth: false,
  compactionSnapshot: null,
  lastCompactionStats: null,
  lastReportedUsage: null,

  setMode: (mode) => set({ mode, activeCustomModeId: null, lastReportedUsage: null }),
  setCustomAgentMode: (modeId) => {
    if (!modeId) {
      set({ activeCustomModeId: null, lastReportedUsage: null });
      return;
    }
    const pStore = usePluginStore.getState();
    const activeModes = collectAgentModeContributions(
      pStore.getAllPlugins(),
      pStore.getEnabledPluginIds()
    );
    const match = activeModes.find((m) => m.mode.id === modeId);
    if (!match) {
      set({ activeCustomModeId: null, lastReportedUsage: null });
      return;
    }
    set((state) => ({
      activeCustomModeId: match.mode.id,
      mode: match.mode.baseEngine,
      lastReportedUsage: null,
      // Only tighten permission automatically (never silently escalate to full_access)
      permission:
        match.mode.defaultPermission === "read_only"
          ? "read_only"
          : state.permission,
    }));
  },
  setPermission: (permission) => set({ permission }),

  refreshHealth: async () => {
    set({ checkingHealth: true });
    try {
      const health = await checkLlmHealth();
      set({ health, checkingHealth: false });
    } catch (err) {
      set({
        health: {
          reachable: false,
          provider: "ollama",
          model: "unknown",
          availableModels: [],
          error: err instanceof Error ? err.message : String(err),
        },
        checkingHealth: false,
      });
    }
  },

  handleChunkEvent: (ev: LlmChunkEvent) => {
    const { activeRequestId } = get();
    if (!activeRequestId || ev.requestId !== activeRequestId) return;

    if (ev.contextFiles.length > 0) {
      useWorkspaceStore.setState({ contextFiles: ev.contextFiles });
    }

    let appliedNotice: string | null = null;
    const targetMsg = ev.done
      ? get().messages.find((m) => m.id === ev.requestId)
      : undefined;

    if (ev.done && targetMsg && targetMsg.mode !== "creator") {
      const finalRaw = (targetMsg.content ?? "") + ev.delta;
      const { actions } = stripAndExtractMentorActions(finalRaw, false);
      if (actions.length > 0) {
        appliedNotice = useTodoStore.getState().applyMentorActions(actions);
      }
    }

    // Live LLM Creator Mode: robust extraction + Stages 1–3 pre-validation +
    // VeriHarness bounded self-healing repair loop (max 2 retries).
    if (ev.done && targetMsg?.mode === "creator") {
      const finalRaw = (targetMsg.content ?? "") + ev.delta;
      const tracker = creatorRepairTrackers.get(ev.requestId);

      if (!ev.error) {
        const parsed = extractCreatorProposalsRobust(finalRaw);
        const evaluations = parsed.proposals.map((proposal) => ({
          proposal,
          validation: preValidateCreatorProposal(proposal),
        }));
        const firstInvalid = evaluations.find((e) => !e.validation.valid);
        const repairErrors =
          parsed.proposals.length === 0
            ? parsed.parseErrors
            : firstInvalid
            ? firstInvalid.validation.errors
            : [];
        const failureSig =
          parsed.proposals.length === 0
            ? `parse:${parsed.parseErrors.join("|")}`
            : firstInvalid
            ? firstInvalid.validation.failureSignature
            : "";

        const canSelfHeal =
          isTauriRuntime() &&
          Boolean(tracker) &&
          repairErrors.length > 0 &&
          (tracker?.attempt ?? 0) < MAX_CREATOR_REPAIR_ATTEMPTS &&
          failureSig.length > 0 &&
          !tracker!.seenFailureSignatures.has(failureSig);

        if (canSelfHeal && tracker) {
          tracker.attempt += 1;
          tracker.seenFailureSignatures.add(failureSig);
          if (!tracker.initialExplanation && parsed.cleanText) {
            tracker.initialExplanation = parsed.cleanText;
          }
          const repairPrompt = buildCreatorRepairPrompt(
            tracker.originalPrompt,
            repairErrors,
            tracker.attempt
          );
          tracker.wireHistory = [
            ...tracker.wireHistory,
            { role: "assistant", content: finalRaw },
            { role: "user", content: repairPrompt },
          ];
          const repairNotice = `Pre-apply validation caught ${repairErrors.length} issue(s) — auto-repairing with Live LLM (attempt ${tracker.attempt}/${MAX_CREATOR_REPAIR_ATTEMPTS})...`;

          set((state) => ({
            isStreaming: true,
            activeRequestId: ev.requestId,
            messages: state.messages.map((m) =>
              m.id !== ev.requestId
                ? m
                : {
                    ...m,
                    content: "",
                    isStreaming: true,
                    todoNotice: repairNotice,
                    error: null,
                  }
            ),
          }));

          void sendChatStream(
            ev.requestId,
            tracker.wireHistory,
            tracker.context,
            "creator",
            get().permission
          ).catch((err) => {
            creatorRepairTrackers.delete(ev.requestId);
            const errMsg = err instanceof Error ? err.message : String(err);
            set((state) => ({
              isStreaming: false,
              activeRequestId: null,
              messages: state.messages.map((m) =>
                m.id === ev.requestId
                  ? { ...m, isStreaming: false, error: errMsg }
                  : m
              ),
            }));
          });
          return;
        }

        const attemptsUsed = tracker?.attempt ?? 0;
        const modelLabel = tracker?.modelLabel;
        const preservedExplanation = tracker?.initialExplanation;
        creatorRepairTrackers.delete(ev.requestId);

        const nextCreatorProposals: CreatorProposalRecord[] | undefined =
          evaluations.length > 0
            ? evaluations.map(({ proposal, validation }) => ({
                proposal,
                status: validation.valid
                  ? ("pending" as const)
                  : ("failed" as const),
                stages: validation.stages,
                error: validation.valid ? null : validation.errors.join(" "),
                source: "live-llm" as const,
                modelLabel,
                repairAttempts: attemptsUsed,
                preValidated: validation.valid,
              }))
            : undefined;

        const cleanDisplay =
          parsed.cleanText ||
          preservedExplanation ||
          (nextCreatorProposals && nextCreatorProposals.length > 0
            ? "Creator proposal ready — review the validated 6-stage pipeline below before applying."
            : finalRaw);

        set((state) => {
          const nextMessages = state.messages.map((m) =>
            m.id !== ev.requestId
              ? m
              : {
                  ...m,
                  content: cleanDisplay,
                  creatorProposals: nextCreatorProposals ?? m.creatorProposals,
                  contextFiles:
                    ev.contextFiles.length > 0
                      ? ev.contextFiles
                      : m.contextFiles,
                  isStreaming: false,
                  todoNotice:
                    attemptsUsed > 0 &&
                    nextCreatorProposals?.every((p) => p.preValidated)
                      ? `Self-healed proposal in ${attemptsUsed} repair pass(es).`
                      : null,
                  error: null,
                }
          );
          const scopedCount = nextMessages.filter(
            (m) =>
              (m.mode ?? "mentor") === state.mode &&
              (m.customModeId ?? null) === (state.activeCustomModeId ?? null) &&
              (m.content.trim().length > 0 ||
                (m.toolSteps?.length ?? 0) > 0 ||
                (m.proposedEdits?.length ?? 0) > 0)
          ).length;
          const nextReportedUsage =
            ev.usage && (ev.usage.totalTokens > 0 || ev.usage.promptTokens > 0)
              ? {
                  usage: ev.usage,
                  mode: state.mode,
                  customModeId: state.activeCustomModeId,
                  model: (
                    useConfigStore.getState().config?.llm.model ??
                    state.health?.model ??
                    ""
                  ).trim(),
                  messageCountAtReport: scopedCount,
                  recordedAt: Date.now(),
                }
              : state.lastReportedUsage;
          return {
            isStreaming: false,
            activeRequestId: null,
            messages: nextMessages,
            lastReportedUsage: nextReportedUsage,
          };
        });
        return;
      }

      creatorRepairTrackers.delete(ev.requestId);
    }

    set((state) => {
      const nextMessages = state.messages.map((m) => {
        if (m.id !== ev.requestId) return m;
        const combined = m.content + ev.delta;
        const nextContent = ev.done
          ? stripAndExtractMentorActions(combined, false).cleanText
          : combined;
        return {
          ...m,
          content: nextContent,
          contextFiles:
            ev.contextFiles.length > 0 ? ev.contextFiles : m.contextFiles,
          isStreaming: !ev.done,
          todoNotice: appliedNotice ?? m.todoNotice,
          error: ev.error ?? m.error,
        };
      });

      let nextReportedUsage = state.lastReportedUsage;
      if (
        ev.done &&
        !ev.error &&
        ev.usage &&
        (ev.usage.totalTokens > 0 || ev.usage.promptTokens > 0)
      ) {
        const scopedCount = nextMessages.filter(
          (m) =>
            (m.mode ?? "mentor") === state.mode &&
            (m.customModeId ?? null) === (state.activeCustomModeId ?? null) &&
            (m.content.trim().length > 0 ||
              (m.toolSteps?.length ?? 0) > 0 ||
              (m.proposedEdits?.length ?? 0) > 0)
        ).length;
        nextReportedUsage = {
          usage: ev.usage,
          mode: state.mode,
          customModeId: state.activeCustomModeId,
          model: (
            useConfigStore.getState().config?.llm.model ??
            state.health?.model ??
            ""
          ).trim(),
          messageCountAtReport: scopedCount,
          recordedAt: Date.now(),
        };
      }

      return {
        isStreaming: ev.done ? false : state.isStreaming,
        activeRequestId: ev.done ? null : state.activeRequestId,
        messages: nextMessages,
        lastReportedUsage: nextReportedUsage,
      };
    });
  },

  handleAgentStepEvent: (ev: AgentStepEvent) => {
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== ev.requestId) return m;
        const existing = m.toolSteps ?? [];
        const idx = existing.findIndex((s) => s.stepId === ev.stepId);
        const nextSteps =
          idx >= 0
            ? existing.map((s, i) => (i === idx ? ev : s))
            : [...existing, ev];
        return { ...m, toolSteps: nextSteps };
      }),
    }));
    if (ev.tool === "run_command" && ev.status === "done") {
      const ws = useWorkspaceStore.getState();
      if (ws.rootPath) {
        void ws.refreshTree();
        void ws.reloadOpenFilesFromDisk();
        void useGitStore.getState().refresh();
      }
    }
  },

  handleAgentEditEvent: (ev: AgentEditEvent) => {
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== ev.requestId) return m;
        const existing = m.proposedEdits ?? [];
        if (existing.some((e) => e.id === ev.id)) return m;
        const nextEdit: ProposedEdit = {
          ...ev,
          status: ev.autoApplied ? "applied" : "pending",
          error: null,
        };
        return { ...m, proposedEdits: [...existing, nextEdit] };
      }),
    }));
    if (ev.autoApplied && ev.actionKind !== "command") {
      const ws = useWorkspaceStore.getState();
      void ws.refreshTree();
      void ws.reloadOpenFilesFromDisk();
      if (ws.rootPath) {
        void useGitStore.getState().refresh();
      }
    }
  },

  applyProposedEdit: async (messageId: string, editId: string) => {
    const msg = get().messages.find((m) => m.id === messageId);
    const edit = msg?.proposedEdits?.find((e) => e.id === editId);
    if (!edit || edit.status === "applying" || edit.status === "applied") return;

    set((state) => ({
      messages: state.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              proposedEdits: (m.proposedEdits ?? []).map((e) =>
                e.id === editId ? { ...e, status: "applying", error: null } : e
              ),
            }
      ),
    }));

    try {
      const res = await resolveAgentEdit(
        edit.id,
        true,
        edit.path,
        edit.newContent,
        edit.actionKind
      );
      if (edit.actionKind === "command") {
        set((state) => ({
          messages: state.messages.map((m) =>
            m.id !== messageId
              ? m
              : {
                  ...m,
                  proposedEdits: (m.proposedEdits ?? []).map((e) =>
                    e.id === editId ? { ...e, status: "applied", error: null } : e
                  ),
                }
          ),
        }));
        return;
      }
      if (!res) {
        throw new Error("Edit was not applied.");
      }
      set((state) => ({
        messages: state.messages.map((m) =>
          m.id !== messageId
            ? m
            : {
                ...m,
                proposedEdits: (m.proposedEdits ?? []).map((e) =>
                  e.id === editId ? { ...e, status: "applied", error: null } : e
                ),
              }
        ),
      }));

      // Sync open tab or open file + refresh workspace tree & Git status
      const ws = useWorkspaceStore.getState();
      await ws.refreshTree();
      if (ws.rootPath) {
        void useGitStore.getState().refresh();
      }
      const normalizeFsPath = (p: string) =>
        p
          .replace(/^\\\\\?\\/, "")
          .replace(/^\/\/\?\//, "")
          .replace(/\\/g, "/")
          .toLowerCase();
      const normFull = normalizeFsPath(res.fullPath);
      const existingTab = useWorkspaceStore
        .getState()
        .openTabs.find(
          (t) =>
            t.kind !== "extension" &&
            t.path &&
            normalizeFsPath(t.path) === normFull
        );
      if (existingTab) {
        useWorkspaceStore.setState((s) => ({
          openTabs: s.openTabs.map((t) =>
            t.id === existingTab.id
              ? {
                  ...t,
                  content: edit.newContent,
                  savedContent: edit.newContent,
                  dirty: false,
                }
              : t
          ),
        }));
      } else {
        await ws.openFile(res.fullPath);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        messages: state.messages.map((m) =>
          m.id !== messageId
            ? m
            : {
                ...m,
                proposedEdits: (m.proposedEdits ?? []).map((e) =>
                  e.id === editId ? { ...e, status: "pending", error: errMsg } : e
                ),
              }
        ),
      }));
    }
  },

  rejectProposedEdit: async (messageId: string, editId: string) => {
    const msg = get().messages.find((m) => m.id === messageId);
    const edit = msg?.proposedEdits?.find((e) => e.id === editId);
    if (!edit || edit.status === "applying" || edit.status === "applied" || edit.status === "rejected") {
      return;
    }

    set((state) => ({
      messages: state.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              proposedEdits: (m.proposedEdits ?? []).map((e) =>
                e.id === editId ? { ...e, status: "rejected", error: null } : e
              ),
            }
      ),
    }));

    try {
      await resolveAgentEdit(edit.id, false, edit.path, edit.newContent, edit.actionKind);
    } catch {
      // Best-effort unblock of waiting backend approval gate
    }
  },

  sendMessage: async (rawText: string) => {
    const text = rawText.trim();
    if (!text || get().isStreaming) return;

    const ws = useWorkspaceStore.getState();
    let context: ChatContextPayload | null = null;
    let attachedFiles: string[] = [];

    if (ws.pendingAgentPrompt) {
      const p = ws.pendingAgentPrompt;
      if (!p.filePath && p.fileName === "Terminal" && p.selectedText) {
        context = {
          filePath: null,
          fileName: "Terminal",
          language: "shell",
          line: null,
          col: null,
          selectedText: p.selectedText,
          surroundingCode: null,
          extraFiles: [],
        };
      } else {
        const safeRel = toSafeRelativeWorkspacePath(p.filePath, ws.rootPath);
        if (safeRel) {
          context = {
            filePath: p.filePath,
            fileName: safeRel,
            language: p.language,
            line: p.line,
            col: p.col,
            selectedText: p.selectedText || null,
            surroundingCode: p.surroundingCode || null,
            extraFiles: [],
          };
          attachedFiles = [safeRel];
        }
      }
      ws.clearPendingAgentPrompt();
    } else {
      const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId);
      if (activeTab && activeTab.kind !== "extension") {
        const safeRel = toSafeRelativeWorkspacePath(activeTab.path, ws.rootPath);
        if (safeRel) {
          const { label } = detectLanguage(activeTab.name);
          context = {
            filePath: activeTab.path,
            fileName: safeRel,
            language: label,
            line: ws.cursor.line,
            col: ws.cursor.col,
            selectedText: ws.cursor.selectedText || null,
            surroundingCode: extractSurroundingSnippet(
              activeTab.content,
              ws.cursor.line
            ),
            extraFiles: [],
          };
          attachedFiles = [safeRel];
        }
      }
    }

    // Inject current Atomic To-Do tasks and recent terminal output into mentor context
    const todoTasks = useTodoStore.getState().tasks;
    const activeTodosSummary =
      todoTasks.length > 0
        ? todoTasks
            .map(
              (t) =>
                `- [${t.status}] (${t.id}) ${t.titleEn}: ${t.description}`
            )
            .join("\n")
        : null;
    const recentTerm =
      ws.terminalOutputLines.length > 0
        ? ws.terminalOutputLines.slice(-30).join("\n")
        : null;

    if (context) {
      context.activeTodos = activeTodosSummary;
      context.terminalOutput = recentTerm;
    } else if (activeTodosSummary || recentTerm) {
      context = {
        filePath: null,
        fileName: "",
        language: "",
        line: null,
        col: null,
        selectedText: null,
        surroundingCode: null,
        extraFiles: [],
        activeTodos: activeTodosSummary,
        terminalOutput: recentTerm,
      };
    }

    // Smart Context & Repo Map v2.0: auto-inject token-budgeted PageRank + BM25
    // architectural context for Mentor and Coder modes when a workspace is open.
    const repoStore = useRepoIndexStore.getState();
    const isCreatorActive = get().mode === "creator" && !get().activeCustomModeId;
    if (repoStore.enabled && ws.rootPath && !isCreatorActive) {
      const openRels = ws.openTabs
        .filter((t) => t.kind !== "extension")
        .map((t) => toSafeRelativeWorkspacePath(t.path, ws.rootPath))
        .filter((p): p is string => Boolean(p));
      const activeRel = attachedFiles[0] ?? null;
      const smart = await repoStore.queryContext(text, activeRel, openRels);
      if (smart && smart.repoMapText.trim().length > 0) {
        if (context) {
          context.repoMapContext = smart.repoMapText;
        } else {
          context = {
            filePath: null,
            fileName: "",
            language: "",
            line: null,
            col: null,
            selectedText: null,
            surroundingCode: null,
            extraFiles: [],
            activeTodos: activeTodosSummary,
            terminalOutput: recentTerm,
            repoMapContext: smart.repoMapText,
          };
        }
        for (const hit of smart.rankedFiles.slice(0, 3)) {
          if (!attachedFiles.includes(hit.path)) {
            attachedFiles.push(hit.path);
          }
        }
      }
    }

    if (attachedFiles.length > 0) {
      useWorkspaceStore.setState({ contextFiles: attachedFiles });
    }

    const pStore = usePluginStore.getState();
    const enabledAgentModes = collectAgentModeContributions(
      pStore.getAllPlugins(),
      pStore.getEnabledPluginIds()
    );
    const requestedCustomId = get().activeCustomModeId;
    const resolvedCustom = requestedCustomId
      ? enabledAgentModes.find((m) => m.mode.id === requestedCustomId) ?? null
      : null;

    // Auto-fallback if an active custom agent plug-in was disabled/unplugged
    if (requestedCustomId && !resolvedCustom) {
      set({ activeCustomModeId: null, mode: "mentor" });
    }

    const activeMode: AgentMode = resolvedCustom ? resolvedCustom.mode.baseEngine : get().mode;
    const customMode = resolvedCustom?.mode ?? null;
    const subAgentRuns: SubAgentRunRecord[] =
      customMode && customMode.supportsSubAgents
        ? buildSubAgentExecutionPlan(
            customMode,
            text,
            get().permission,
            context?.fileName || "workspace"
          )
        : [];

    const userMsg: UiChatMessage = {
      id: makeId("user"),
      role: "user",
      content: text,
      contextFiles: attachedFiles,
      createdAt: Date.now(),
      mode: activeMode,
      customModeId: customMode?.id ?? null,
      customModeName: customMode?.name ?? null,
    };

    const requestId = makeId("assistant");
    const assistantPlaceholder: UiChatMessage = {
      id: requestId,
      role: "assistant",
      content: "",
      contextFiles: attachedFiles,
      createdAt: Date.now(),
      mode: activeMode,
      customModeId: customMode?.id ?? null,
      customModeName: customMode?.name ?? null,
      subAgentRuns,
      isStreaming: true,
      error: null,
      toolSteps: [],
      proposedEdits: [],
    };

    // Pre-flight Core Boundary Guard for Creator Mode: block requests targeting
    // protected Buz core files immediately before spending LLM tokens.
    if (activeMode === "creator") {
      const coreBlockMsg = detectCoreModificationRequest(text);
      if (coreBlockMsg) {
        const blockedReply: UiChatMessage = {
          ...assistantPlaceholder,
          content: coreBlockMsg,
          isStreaming: false,
          error: null,
        };
        set((state) => ({
          messages: [...state.messages, userMsg, blockedReply],
          isStreaming: false,
          activeRequestId: null,
          compactionSnapshot: null,
          lastCompactionStats: null,
        }));
        return;
      }
    }

    const creatorSnapshot =
      activeMode === "creator"
        ? captureCreatorRuntimeSnapshot(get().health)
        : null;

    // Isolate wire history by active mode & custom mode so switching modes mid-chat
    // never leaks previous personas into the new agent.
    const outboundUserContent =
      activeMode === "creator" && creatorSnapshot
        ? buildCreatorUserEnvelope(text, creatorSnapshot)
        : customMode
        ? wrapPromptForCustomAgentMode(customMode, text, subAgentRuns)
        : text;

    const historyForWire: WireChatMessage[] = [
      ...get().messages
        .filter(
          (m) =>
            m.content.trim().length > 0 &&
            (m.mode ?? "mentor") === activeMode &&
            (m.customModeId ?? null) === (customMode?.id ?? null)
        )
        .map((m) => ({
          role: m.role,
          content: m.content,
        })),
      { role: "user" as const, content: outboundUserContent },
    ];

    set((state) => ({
      messages: [...state.messages, userMsg, assistantPlaceholder],
      isStreaming: true,
      activeRequestId: requestId,
      compactionSnapshot: null,
      lastCompactionStats: null,
    }));

    if (!isTauriRuntime()) {
      if (activeMode === "creator") {
        if (isCreatorConversationalPrompt(text)) {
          const isAr = /[\u0600-\u06FF]/.test(text);
          const introReply = isAr
            ? "أنا **وضع المُنشئ (Buz Creator Mode)** — معماري الإضافات والثيمات الآمن داخل **Buz IDE**. أقدر أصمم لك **ثيمات مخصصة**، **أزرار وإضافات واجهة**، أو **وكلاء مخصصين مع وكلاء فرعيين** بتحميل فوري ذرّي من 6 مراحل مع إمكانية التراجع بنقرة واحدة بدون لمس ملفات النواة.\n\nصف لي الثيم أو الإضافة أو الوكيل اللي تبي نبنيه الآن!"
            : "I'm **Buz Creator Mode** — your sandboxed IDE architect inside **Buz IDE**. I can build **custom themes** (WCAG-verified), **UI toolbar/status-bar plug-ins**, and **custom Agent + Sub-Agent modes** with 6-stage atomic hot-reload and 1-click rollback without touching core files.\n\nTell me what theme, plug-in, or custom agent you'd like to create!";
          setTimeout(() => {
            set((state) => ({
              isStreaming: false,
              activeRequestId: null,
              messages: state.messages.map((m) =>
                m.id === requestId
                  ? { ...m, content: introReply, isStreaming: false }
                  : m
              ),
            }));
          }, 20);
          return;
        }
        const synthesized = synthesizeCreatorProposalFromPrompt(text);
        const preVal = preValidateCreatorProposal(synthesized.proposal);
        const creatorRec: CreatorProposalRecord = {
          proposal: synthesized.proposal,
          status: preVal.valid ? "pending" : "failed",
          stages: preVal.stages,
          error: preVal.valid ? null : preVal.errors.join(" "),
          source: "offline-blueprint",
          preValidated: preVal.valid,
        };
        window.setTimeout(() => {
          set((state) => ({
            isStreaming: false,
            activeRequestId: null,
            messages: state.messages.map((m) =>
              m.id === requestId
                ? {
                    ...m,
                    content: synthesized.replyText,
                    isStreaming: false,
                    creatorProposals: [creatorRec],
                  }
                : m
            ),
          }));
        }, 80);
        return;
      }
      const previewReply = customMode
        ? [
            `**${customMode.name}** (\`${customMode.id}\` plug-in · engine: \`${customMode.baseEngine}\`) completed analysis on **${context?.fileName || "your workspace"}**:`,
            ``,
            ...(subAgentRuns.length > 0
              ? [
                  `### Synthesized Sub-Agent Report (${subAgentRuns.length} sub-agents)`,
                  ...subAgentRuns.map(
                    (sa) => `- **${sa.name}** (\`${sa.permissionScope}\`): ${sa.summary}`
                  ),
                  ``,
                ]
              : []),
            `Next recommended action under **${customMode.name}** directives: review the highlighted findings and apply minimal verified changes.`,
          ].join("\n")
        : [
        `Looking at **${context?.fileName || "your file"}**, let's break this into small atomic steps:`,
        ``,
        `1. Declare two input variables using \`int\` or \`double\`.`,
        `2. Compute the sum into a descriptive variable.`,
        `3. Print the formatted result to the console.`,
        ``,
        `Here is a short syntax pattern (fill in the \`___\` blanks):`,
        ``,
        "```java",
        "int a = ___;",
        "int sum = a + ___;",
        "System.out.println(sum);",
        "```",
        ``,
        `<buz_todo>{"action":"set_tasks","tasks":[{"title":"Declare two numeric variables","description":"Create two variables inside main() to hold the values to add."},{"title":"Compute and store the sum","description":"Declare a third variable that adds the first two values."},{"title":"Print the sum result","description":"Output the sum variable cleanly to the console."}]}</buz_todo>`,
      ].join("\n");
      window.setTimeout(() => {
        get().handleChunkEvent({
          requestId,
          delta: previewReply,
          done: true,
          error: null,
          contextFiles: attachedFiles,
        });
      }, 80);
      return;
    }

    try {
      if (activeMode === "creator") {
        creatorRepairTrackers.set(requestId, {
          originalPrompt: text,
          wireHistory: historyForWire,
          context,
          attempt: 0,
          seenFailureSignatures: new Set<string>(),
          modelLabel: creatorSnapshot?.modelLabel,
        });
      }
      const usedFiles = await sendChatStream(
        requestId,
        historyForWire,
        context,
        activeMode,
        get().permission
      );
      if (usedFiles.length > 0) {
        useWorkspaceStore.setState({ contextFiles: usedFiles });
      }
    } catch (err) {
      creatorRepairTrackers.delete(requestId);
      const errMsg = err instanceof Error ? err.message : String(err);
      set((state) => ({
        isStreaming: false,
        activeRequestId: null,
        messages: state.messages.map((m) =>
          m.id === requestId
            ? {
                ...m,
                isStreaming: false,
                error: errMsg,
              }
            : m
        ),
      }));
    }
  },

  stopStreaming: async () => {
    const { activeRequestId } = get();
    if (!activeRequestId) return;
    creatorRepairTrackers.delete(activeRequestId);
    await cancelChatStream(activeRequestId);
    set((state) => ({
      isStreaming: false,
      activeRequestId: null,
      messages: state.messages.map((m) =>
        m.id === activeRequestId
          ? {
              ...m,
              isStreaming: false,
              proposedEdits: (m.proposedEdits ?? []).map((e) =>
                e.status === "pending" ? { ...e, status: "rejected" } : e
              ),
            }
          : m
      ),
    }));
  },

  acknowledgeCreatorHighRisk: (messageId, proposalId) => {
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              creatorProposals: (m.creatorProposals ?? []).map((rec) =>
                rec.proposal.id === proposalId && rec.status === "pending"
                  ? { ...rec, status: "confirm_step1" as const }
                  : rec
              ),
            }
      ),
    }));
  },

  applyCreatorProposal: async (messageId, proposalId) => {
    const msg = get().messages.find((m) => m.id === messageId);
    const rec = msg?.creatorProposals?.find((r) => r.proposal.id === proposalId);
    if (!rec) return;
    if (rec.proposal.requiresDoubleConfirm && rec.status !== "confirm_step1") {
      return;
    }
    const bridge = makeCreatorRuntimeBridge(get);
    const result = await runCreatorSixStageHotReload(rec.proposal, bridge);
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              creatorProposals: (m.creatorProposals ?? []).map((r) =>
                r.proposal.id === proposalId
                  ? {
                      ...r,
                      status: result.ok ? ("applied" as const) : ("failed" as const),
                      stages: result.stages,
                      snapshot: result.snapshot,
                      error: result.error ?? null,
                    }
                  : r
              ),
            }
      ),
    }));
  },

  rollbackCreatorProposal: async (messageId, proposalId) => {
    const msg = get().messages.find((m) => m.id === messageId);
    const rec = msg?.creatorProposals?.find((r) => r.proposal.id === proposalId);
    if (!rec?.snapshot) return;
    const bridge = makeCreatorRuntimeBridge(get);
    await rollbackCreatorHotReload(rec.snapshot, bridge);
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id !== messageId
          ? m
          : {
              ...m,
              creatorProposals: (m.creatorProposals ?? []).map((r) =>
                r.proposal.id === proposalId
                  ? { ...r, status: "rolled_back" as const }
                  : r
              ),
            }
      ),
    }));
  },

  compactSession: (focusNote?: string) => {
    const state = get();
    if (state.isStreaming) return null;

    const result = compactChatMessages(state.messages, {
      activeMode: state.mode,
      activeCustomModeId: state.activeCustomModeId,
      focusNote,
      checkpointId: makeId("compact"),
    });

    if (!result.didCompact || !result.stats) {
      return null;
    }

    set({
      compactionSnapshot: state.messages,
      messages: result.messages,
      lastCompactionStats: result.stats,
      lastReportedUsage: null,
    });
    return result.stats;
  },

  undoCompaction: () => {
    const state = get();
    if (state.isStreaming || !state.compactionSnapshot) return false;
    set({
      messages: state.compactionSnapshot,
      compactionSnapshot: null,
      lastCompactionStats: null,
      lastReportedUsage: null,
    });
    return true;
  },

  clearChat: () => {
    creatorRepairTrackers.clear();
    set({
      messages: [],
      isStreaming: false,
      activeRequestId: null,
      compactionSnapshot: null,
      lastCompactionStats: null,
      lastReportedUsage: null,
    });
    useWorkspaceStore.setState({ contextFiles: [] });
  },
}));
