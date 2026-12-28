import type { AgentMode, LlmUsage } from "./llm";

export type ContextHealthZone = "healthy" | "warning" | "critical";

export interface ContextWindowSpec {
  totalTokens: number;
  reserveBufferTokens: number;
  usableTokens: number;
  isLocalEstimate: boolean;
  isExactWindow: boolean;
  label: string;
}

export interface ContextCategoryBreakdown {
  systemTokens: number;
  workspaceTokens: number;
  conversationTokens: number;
  toolAndEditTokens: number;
}

export interface ContextMetrics {
  totalUsedTokens: number;
  usableWindowTokens: number;
  totalWindowTokens: number;
  reserveBufferTokens: number;
  percentUsed: number;
  barWidthPercent: number;
  zone: ContextHealthZone;
  categories: ContextCategoryBreakdown;
  activeMessageCount: number;
  canCompact: boolean;
  isLocalEstimate: boolean;
  isExactUsage: boolean;
  isExactWindow: boolean;
  cachedTokens: number | null;
  modelLabel: string;
}

export interface CompactableToolStep {
  stepId?: string;
  label: string;
  status: string;
  tool?: string;
  kind?: string;
}

export interface CompactableProposedEdit {
  id: string;
  path: string;
  oldContent?: string;
  newContent: string;
  status: string;
  actionKind?: "edit" | "command";
  error?: string | null;
}

export interface CompactableMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  contextFiles: string[];
  createdAt: number;
  mode?: AgentMode;
  customModeId?: string | null;
  customModeName?: string | null;
  isStreaming?: boolean;
  error?: string | null;
  toolSteps?: CompactableToolStep[];
  proposedEdits?: CompactableProposedEdit[];
  isCompactionCheckpoint?: boolean;
  compactionStats?: CompactionStats;
}

export interface CompactionStats {
  beforeTokens: number;
  afterTokens: number;
  savedTokens: number;
  savedPercent: number;
  compactedMessageCount: number;
  keptMessageCount: number;
  preservedFilesCount: number;
  preservedErrorsCount: number;
  maskedToolStepsCount: number;
  durationMs: number;
  timestamp: number;
  focusNote?: string;
}

export interface CompactionOptions {
  activeMode: AgentMode;
  activeCustomModeId?: string | null;
  keepRecentMessages?: number;
  keepRecentTokenBudget?: number;
  focusNote?: string;
  checkpointId?: string;
}

export interface CompactionResult<T extends CompactableMessage> {
  didCompact: boolean;
  messages: T[];
  stats: CompactionStats | null;
}

export interface ReportedUsageSnapshot {
  usage: LlmUsage;
  mode: AgentMode;
  customModeId?: string | null;
  model?: string | null;
  messageCountAtReport?: number;
}

export interface ComputeContextMetricsInput {
  messages: CompactableMessage[];
  activeMode: AgentMode;
  activeCustomModeId?: string | null;
  provider?: string;
  model?: string;
  baseUrl?: string;
  activeFileContent?: string | null;
  repoMapText?: string | null;
  terminalOutput?: string | null;
  activeTodosText?: string | null;
  customModePrompt?: string | null;
  reportedContextWindowTokens?: number | null;
  lastReportedUsage?: ReportedUsageSnapshot | null;
}

const ARABIC_OR_CJK_RE =
  /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/;
const CODE_PUNCT_RE = /[{}[\]();,.<>=+\-*/:&|!\\`~^%$#@?]/;
const WHITESPACE_RE = /\s/;

/**
 * Code- and multilingual-aware token estimator.
 * Accounts for denser tokenization in Arabic/CJK (~2.1 chars/token) and code punctuation (~2.6 chars/token)
 * compared to standard English prose (~4.0 chars/token).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let score = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ARABIC_OR_CJK_RE.test(ch)) {
      score += 0.48;
    } else if (WHITESPACE_RE.test(ch)) {
      score += 0.22;
    } else if (CODE_PUNCT_RE.test(ch)) {
      score += 0.38;
    } else {
      score += 0.25;
    }
  }
  return Math.max(1, Math.ceil(score));
}

export function estimateMessageTokens(msg: CompactableMessage): {
  conversation: number;
  toolAndEdit: number;
  total: number;
} {
  const baseOverhead = 4;
  const conversation = baseOverhead + estimateTokens(msg.content || "") + (msg.error ? estimateTokens(msg.error) : 0);

  let toolAndEdit = 0;
  if (msg.toolSteps && msg.toolSteps.length > 0) {
    for (const step of msg.toolSteps) {
      toolAndEdit += 4 + estimateTokens(step.label || "") + estimateTokens(step.tool || "");
    }
  }
  if (msg.proposedEdits && msg.proposedEdits.length > 0) {
    for (const edit of msg.proposedEdits) {
      toolAndEdit += 8 + estimateTokens(edit.path || "");
      // Proposed edits in UI carry full diffs; count bounded representation sent/kept in context
      const boundedNew = (edit.newContent || "").slice(0, 6000);
      toolAndEdit += estimateTokens(boundedNew);
    }
  }

  return {
    conversation,
    toolAndEdit,
    total: conversation + toolAndEdit,
  };
}

/**
 * Resolves the effective context window for cloud and local providers.
 * Local Ollama / localhost endpoints use realistic conservative defaults (8K–32K)
 * because local runtimes frequently cap `num_ctx` below model paper limits.
 */
export function resolveModelContextWindow(
  provider?: string,
  model?: string,
  baseUrl?: string,
  reportedContextWindowTokens?: number | null
): ContextWindowSpec {
  const normProvider = (provider ?? "ollama").trim().toLowerCase();
  const normModel = (model ?? "").trim().toLowerCase();
  const normUrl = (baseUrl ?? "").trim().toLowerCase();

  const hasExactReported =
    typeof reportedContextWindowTokens === "number" &&
    Number.isFinite(reportedContextWindowTokens) &&
    reportedContextWindowTokens >= 1_024;

  const isLocal =
    normProvider === "ollama" ||
    (normProvider === "custom" &&
      (!normUrl || /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(normUrl)));

  let totalTokens = 32_768;
  let isLocalEstimate = false;

  if (hasExactReported) {
    totalTokens = Math.round(reportedContextWindowTokens);
    isLocalEstimate = false;
  } else if (isLocal) {
    isLocalEstimate = true;
    if (/(70b|72b|32b|34b|command-r|qwen3:32b)/i.test(normModel)) {
      totalTokens = 32_768;
    } else if (/(14b|16b|22b|27b|coder|deepseek)/i.test(normModel)) {
      totalTokens = 16_384;
    } else {
      totalTokens = 8_192;
    }
  } else if (/gemini-(2\.5|2\.0|1\.5|3)/i.test(normModel) || normProvider === "gemini") {
    totalTokens = 1_000_000;
  } else if (/claude-(3|4|sonnet|opus|haiku)/i.test(normModel) || normProvider === "anthropic") {
    totalTokens = 200_000;
  } else if (/gpt-4\.1/i.test(normModel)) {
    totalTokens = 1_000_000;
  } else if (/(gpt-4o|gpt-5|o1|o3|o4|llama-4|llama-3\.[13]|qwen3|qwen2\.5|mistral-large)/i.test(normModel)) {
    totalTokens = 128_000;
  } else if (/deepseek/i.test(normModel) || normProvider === "deepseek") {
    totalTokens = 128_000;
  } else if (normProvider === "groq") {
    totalTokens = 128_000;
  } else if (normProvider === "openai" || normProvider === "openrouter") {
    totalTokens = 128_000;
  }

  const reserveBufferTokens = Math.min(20_000, Math.round(totalTokens * 0.15));
  const usableTokens = Math.max(1_024, totalTokens - reserveBufferTokens);

  return {
    totalTokens,
    reserveBufferTokens,
    usableTokens,
    isLocalEstimate,
    isExactWindow: hasExactReported,
    label: model?.trim() || normProvider,
  };
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens >= 10_000_000 ? 0 : 1)}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1)}k`;
  }
  return String(Math.max(0, Math.round(tokens)));
}

function matchesActiveScope(
  msg: CompactableMessage,
  activeMode: AgentMode,
  activeCustomModeId?: string | null
): boolean {
  return (
    (msg.mode ?? "mentor") === activeMode &&
    (msg.customModeId ?? null) === (activeCustomModeId ?? null)
  );
}

/**
 * Computes live context usage, 4-category breakdown, health zone, and compaction eligibility.
 */
function scaleCategoriesToTotal(
  raw: ContextCategoryBreakdown,
  targetTotal: number
): ContextCategoryBreakdown {
  const safeTarget = Math.max(0, Math.round(targetTotal));
  const rawSum =
    raw.systemTokens +
    raw.workspaceTokens +
    raw.conversationTokens +
    raw.toolAndEditTokens;

  if (safeTarget === 0) {
    return {
      systemTokens: 0,
      workspaceTokens: 0,
      conversationTokens: 0,
      toolAndEditTokens: 0,
    };
  }
  if (rawSum <= 0) {
    return {
      systemTokens: 0,
      workspaceTokens: 0,
      conversationTokens: safeTarget,
      toolAndEditTokens: 0,
    };
  }

  const ratio = safeTarget / rawSum;
  const scaled: ContextCategoryBreakdown = {
    systemTokens: Math.round(raw.systemTokens * ratio),
    workspaceTokens: Math.round(raw.workspaceTokens * ratio),
    conversationTokens: Math.round(raw.conversationTokens * ratio),
    toolAndEditTokens: Math.round(raw.toolAndEditTokens * ratio),
  };

  const scaledSum =
    scaled.systemTokens +
    scaled.workspaceTokens +
    scaled.conversationTokens +
    scaled.toolAndEditTokens;
  const diff = safeTarget - scaledSum;
  if (diff !== 0) {
    // Apply rounding remainder to the largest category so categories always sum exactly to totalUsedTokens
    const keys: Array<keyof ContextCategoryBreakdown> = [
      "conversationTokens",
      "systemTokens",
      "workspaceTokens",
      "toolAndEditTokens",
    ];
    let bestKey: keyof ContextCategoryBreakdown = "conversationTokens";
    for (const k of keys) {
      if (scaled[k] > scaled[bestKey]) bestKey = k;
    }
    scaled[bestKey] = Math.max(0, scaled[bestKey] + diff);
  }
  return scaled;
}

export function computeContextMetrics(input: ComputeContextMetricsInput): ContextMetrics {
  const spec = resolveModelContextWindow(
    input.provider,
    input.model,
    input.baseUrl,
    input.reportedContextWindowTokens
  );

  // Base system prompt tokens per mode (Mentor/Coder/Creator system directives)
  const baseSystemTokens =
    input.activeMode === "creator" ? 1_100 : input.activeMode === "coder" ? 950 : 750;
  const customPromptTokens = input.customModePrompt ? estimateTokens(input.customModePrompt) : 0;
  const estSystemTokens = baseSystemTokens + customPromptTokens;

  // Workspace context injected on sendMessage
  const activeSnippet = (input.activeFileContent ?? "").slice(0, 4000);
  const estWorkspaceTokens =
    estimateTokens(activeSnippet) +
    estimateTokens(input.repoMapText ?? "") +
    estimateTokens(input.terminalOutput ?? "") +
    estimateTokens(input.activeTodosText ?? "");

  const scopedMessages = input.messages.filter(
    (m) =>
      matchesActiveScope(m, input.activeMode, input.activeCustomModeId) &&
      (m.content.trim().length > 0 || (m.toolSteps?.length ?? 0) > 0 || (m.proposedEdits?.length ?? 0) > 0)
  );

  let estConversationTokens = 0;
  let estToolAndEditTokens = 0;

  for (const msg of scopedMessages) {
    const est = estimateMessageTokens(msg);
    estConversationTokens += est.conversation;
    estToolAndEditTokens += est.toolAndEdit;
  }

  const rawCategories: ContextCategoryBreakdown = {
    systemTokens: estSystemTokens,
    workspaceTokens: estWorkspaceTokens,
    conversationTokens: estConversationTokens,
    toolAndEditTokens: estToolAndEditTokens,
  };
  const estTotal =
    estSystemTokens + estWorkspaceTokens + estConversationTokens + estToolAndEditTokens;

  // Anchor to exact provider-reported usage when available for the active scope & model
  const rep = input.lastReportedUsage;
  const normInputModel = (input.model ?? "").trim().toLowerCase();
  const normRepModel = (rep?.model ?? "").trim().toLowerCase();
  const modelMatches = !normRepModel || !normInputModel || normRepModel === normInputModel;
  const countAtReport = rep?.messageCountAtReport ?? scopedMessages.length;

  const hasValidExactUsage =
    Boolean(rep) &&
    (rep!.usage.totalTokens > 0 || rep!.usage.promptTokens > 0) &&
    rep!.mode === input.activeMode &&
    (rep!.customModeId ?? null) === (input.activeCustomModeId ?? null) &&
    modelMatches &&
    scopedMessages.length >= countAtReport;

  let totalUsedTokens = estTotal;
  let categories = rawCategories;
  let isExactUsage = false;
  let cachedTokens: number | null = null;

  if (hasValidExactUsage && rep) {
    const reportedBase =
      rep.usage.totalTokens > 0
        ? rep.usage.totalTokens
        : rep.usage.promptTokens + rep.usage.completionTokens;

    let incrementalDelta = 0;
    if (scopedMessages.length > countAtReport) {
      for (let i = countAtReport; i < scopedMessages.length; i++) {
        incrementalDelta += estimateMessageTokens(scopedMessages[i]).total;
      }
    }

    totalUsedTokens = reportedBase + incrementalDelta;
    categories = scaleCategoriesToTotal(rawCategories, totalUsedTokens);
    isExactUsage = true;
    cachedTokens =
      typeof rep.usage.cachedTokens === "number" && rep.usage.cachedTokens > 0
        ? rep.usage.cachedTokens
        : null;
  }

  const percentUsed = Math.round((totalUsedTokens / spec.usableTokens) * 1000) / 10;
  const barWidthPercent = Math.min(100, Math.max(0, percentUsed));

  const zone: ContextHealthZone =
    percentUsed >= 80 ? "critical" : percentUsed >= 60 ? "warning" : "healthy";

  // Compaction is meaningful when there are at least 4 scoped messages (or >= 3 with substantial tokens)
  const nonCheckpointCount = scopedMessages.filter((m) => !m.isCompactionCheckpoint).length;
  const canCompact =
    scopedMessages.length >= 4 ||
    (nonCheckpointCount >= 3 && categories.conversationTokens + categories.toolAndEditTokens >= 900);

  return {
    totalUsedTokens,
    usableWindowTokens: spec.usableTokens,
    totalWindowTokens: spec.totalTokens,
    reserveBufferTokens: spec.reserveBufferTokens,
    percentUsed,
    barWidthPercent,
    zone,
    categories,
    activeMessageCount: scopedMessages.length,
    canCompact,
    isLocalEstimate: spec.isLocalEstimate,
    isExactUsage,
    isExactWindow: spec.isExactWindow,
    cachedTokens,
    modelLabel: spec.label,
  };
}

const FILE_PATH_RE =
  /(?:^|[\s`"'(])((?:[a-zA-Z0-9_.-]+\/)+[a-zA-Z0-9_.-]+\.(?:ts|tsx|js|jsx|rs|py|java|c|cpp|h|hpp|go|json|toml|css|html|md|yml|yaml|sql|sh)|[a-zA-Z0-9_-]+\.(?:ts|tsx|js|jsx|rs|py|java|json|toml|css|html|md))(?:[\s`"',:.)]|$)/g;

const ERROR_LINE_RE =
  /(?:TypeError|ReferenceError|SyntaxError|RangeError|Error:|TS\d{4}|E0\d{3}|panic|Exception|FAILED|exit code \d+|Cannot find|undefined is not|خطأ|فشل)[^\n]{0,180}/gi;

const CONSTRAINT_LINE_RE =
  /(?:^|[.\n])\s*([^.\n]{8,180}(?:\b(?:must|never|don't|do not|only|without|keep|avoid|strictly|always|require)\b|لا تلمس|فقط|بدون|لا تغير|احفظ|ممنوع)[^.\n]{0,120})/gi;

function truncateInline(text: string, maxLen: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`;
}

function stripCodeFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, "[code block masked]");
}

/**
 * Finds a clean user-message boundary so compaction never splits a user/assistant turn
 * or orphans tool results from their request (Pi / OpenCode invariant).
 */
export function findSafeCutIndex(
  scopedMessages: CompactableMessage[],
  keepRecentMessages: number,
  keepRecentTokenBudget: number
): number {
  if (scopedMessages.length <= 2) return 0;

  const maxKeep = Math.max(2, Math.min(keepRecentMessages, scopedMessages.length - 2));
  let keptTokens = 0;
  let cutIndex = scopedMessages.length;

  // Walk backwards up to `maxKeep` recent messages, stopping early if token budget is exceeded
  // (always keeping at least the last 2 messages = latest user/assistant turn).
  for (let i = scopedMessages.length - 1; i >= scopedMessages.length - maxKeep; i--) {
    const est = estimateMessageTokens(scopedMessages[i]).total;
    const keptSoFar = scopedMessages.length - i;
    if (keptSoFar > 2 && keptTokens + est > keepRecentTokenBudget) {
      break;
    }
    keptTokens += est;
    cutIndex = i;
  }

  // Snap forward or backward to a clean user message boundary
  if (scopedMessages[cutIndex]?.role !== "user") {
    let forwardUser = -1;
    for (let i = cutIndex + 1; i < scopedMessages.length - 1; i++) {
      if (scopedMessages[i].role === "user") {
        forwardUser = i;
        break;
      }
    }
    if (forwardUser !== -1) {
      cutIndex = forwardUser;
    } else {
      for (let i = cutIndex - 1; i >= 1; i--) {
        if (scopedMessages[i].role === "user") {
          cutIndex = i;
          break;
        }
      }
    }
  }

  // Must compact at least 2 messages to be worthwhile
  return cutIndex >= 2 ? cutIndex : 0;
}

/**
 * Hybrid Two-Tier Deterministic + Structured Checkpoint Compaction.
 *
 * Tier 1: Deterministic artifact extraction & observation masking (file paths, edits,
 *         error signatures, user constraints, tool-step counts).
 * Tier 2: Structured `<session_compaction_checkpoint>` handoff + verbatim recent tail
 *         on a clean user-turn boundary.
 *
 * Zero extra LLM latency, 100% offline-compatible (Ollama/LM Studio), zero hallucination
 * of file paths or error codes, and prompt-cache friendly (runs only on explicit trigger).
 */
export function compactChatMessages<T extends CompactableMessage>(
  allMessages: T[],
  options: CompactionOptions
): CompactionResult<T> {
  const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const keepRecentMessages = options.keepRecentMessages ?? 4;
  const keepRecentTokenBudget = options.keepRecentTokenBudget ?? 3_200;

  const scopedIndices: number[] = [];
  const scopedMessages: T[] = [];

  for (let i = 0; i < allMessages.length; i++) {
    const m = allMessages[i];
    if (matchesActiveScope(m, options.activeMode, options.activeCustomModeId)) {
      scopedIndices.push(i);
      scopedMessages.push(m);
    }
  }

  if (scopedMessages.length < 3) {
    return { didCompact: false, messages: allMessages, stats: null };
  }

  const cutIndex = findSafeCutIndex(scopedMessages, keepRecentMessages, keepRecentTokenBudget);
  if (cutIndex < 2) {
    return { didCompact: false, messages: allMessages, stats: null };
  }

  const toCompact = scopedMessages.slice(0, cutIndex);
  const toKeep = scopedMessages.slice(cutIndex);

  const beforeTokens = scopedMessages.reduce(
    (sum, m) => sum + estimateMessageTokens(m).total,
    0
  );

  // Extract structured artifacts deterministically from `toCompact`
  const priorCheckpoint = toCompact.find((m) => m.isCompactionCheckpoint);
  const priorGoalMatch = priorCheckpoint?.content.match(/^\*\*Goal:\*\*\s*(.+)$/m);
  const priorFocusMatch = priorCheckpoint?.content.match(/^\*\*Pinned Focus:\*\*\s*(.+)$/m);
  const firstUserMsg = toCompact.find((m) => m.role === "user" && !m.isCompactionCheckpoint);
  const sessionGoal = priorGoalMatch?.[1]?.trim()
    ? truncateInline(priorGoalMatch[1].trim(), 240)
    : firstUserMsg
    ? truncateInline(stripCodeFences(firstUserMsg.content), 240)
    : "Continue active coding session.";

  const filesSet = new Set<string>();
  const editsList: string[] = [];
  const errorsSet = new Set<string>();
  const constraintsSet = new Set<string>();
  const toolCounts = new Map<string, number>();
  let maskedToolStepsCount = 0;

  const userTurnsSummary: string[] = [];

  for (const msg of toCompact) {
    for (const f of msg.contextFiles ?? []) {
      if (f && f.trim()) filesSet.add(f.trim());
    }

    // Extract file paths mentioned in text
    FILE_PATH_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = FILE_PATH_RE.exec(msg.content)) !== null) {
      const candidate = match[1]?.trim();
      if (candidate && candidate.length <= 120) {
        filesSet.add(candidate);
      }
    }

    // Extract errors from message text and error field
    if (msg.error?.trim()) {
      errorsSet.add(truncateInline(msg.error, 160));
    }
    ERROR_LINE_RE.lastIndex = 0;
    while ((match = ERROR_LINE_RE.exec(msg.content)) !== null) {
      const errText = truncateInline(match[0], 160);
      if (errText.length >= 8 && errorsSet.size < 8) {
        errorsSet.add(errText);
      }
    }

    // Carry forward prior checkpoint constraints across multi-round compactions
    if (msg.isCompactionCheckpoint) {
      const constraintBlock = msg.content.match(
        /\*\*Key Constraints & Decisions:\*\*\n((?:- .+\n?)+)/
      );
      if (constraintBlock?.[1]) {
        for (const rawLine of constraintBlock[1].split("\n")) {
          const item = rawLine.replace(/^-\s*/, "").trim();
          if (item.length >= 8 && constraintsSet.size < 6) {
            constraintsSet.add(item);
          }
        }
      }
    }

    // Extract user constraints & decisions
    if (msg.role === "user" && !msg.isCompactionCheckpoint) {
      const plain = stripCodeFences(msg.content);
      CONSTRAINT_LINE_RE.lastIndex = 0;
      while ((match = CONSTRAINT_LINE_RE.exec(plain)) !== null) {
        const line = truncateInline(match[1] ?? match[0], 150);
        if (line.length >= 12 && constraintsSet.size < 6) {
          constraintsSet.add(line);
        }
      }
      if (msg !== firstUserMsg && userTurnsSummary.length < 5) {
        userTurnsSummary.push(truncateInline(plain, 130));
      }
    }

    // Summarize tool steps (JetBrains observation masking)
    for (const step of msg.toolSteps ?? []) {
      maskedToolStepsCount += 1;
      const toolName = step.tool || step.kind || "step";
      toolCounts.set(toolName, (toolCounts.get(toolName) ?? 0) + 1);
    }

    // Record proposed/applied/rejected edits
    for (const edit of msg.proposedEdits ?? []) {
      if (edit.path) filesSet.add(edit.path);
      const kind = edit.actionKind === "command" ? "cmd" : "edit";
      editsList.push(`${edit.path} (${kind}: ${edit.status})`);
      if (edit.error) {
        errorsSet.add(truncateInline(`${edit.path}: ${edit.error}`, 160));
      }
    }
  }

  const files = Array.from(filesSet).slice(0, 14);
  const errors = Array.from(errorsSet).slice(0, 6);
  const constraints = Array.from(constraintsSet).slice(0, 5);
  const edits = Array.from(new Set(editsList)).slice(0, 8);

  const lines: string[] = [
    `<session_compaction_checkpoint compacted_messages="${toCompact.length}" kept_recent="${toKeep.length}">`,
    `### Session Compaction Checkpoint`,
    `**Goal:** ${sessionGoal}`,
  ];

  const cleanFocus = options.focusNote?.trim() || priorFocusMatch?.[1]?.trim();
  if (cleanFocus) {
    lines.push(`**Pinned Focus:** ${truncateInline(cleanFocus, 200)}`);
  }

  if (files.length > 0) {
    lines.push(`**Files Referenced (${files.length}):** ${files.map((f) => `\`${f}\``).join(", ")}`);
  }

  if (edits.length > 0) {
    lines.push(`**Edits & Actions:**`);
    for (const e of edits) {
      lines.push(`- ${e}`);
    }
  }

  if (errors.length > 0) {
    lines.push(`**Active Errors & Diagnostics:**`);
    for (const err of errors) {
      lines.push(`- ${err}`);
    }
  }

  if (constraints.length > 0) {
    lines.push(`**Key Constraints & Decisions:**`);
    for (const c of constraints) {
      lines.push(`- ${c}`);
    }
  }

  if (userTurnsSummary.length > 0) {
    lines.push(`**Prior Steps Covered:**`);
    for (const s of userTurnsSummary) {
      lines.push(`- ${s}`);
    }
  }

  if (maskedToolStepsCount > 0) {
    const breakdown = Array.from(toolCounts.entries())
      .map(([tool, count]) => `${tool}×${count}`)
      .join(", ");
    lines.push(`**Masked Tool Observations:** ${maskedToolStepsCount} steps (${breakdown})`);
  }

  lines.push(`</session_compaction_checkpoint>`);
  const checkpointContent = lines.join("\n");

  const checkpointId =
    options.checkpointId ??
    `compact-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const templateMsg = toCompact[0];
  const checkpointBase: CompactableMessage = {
    id: checkpointId,
    role: "assistant",
    content: checkpointContent,
    contextFiles: files.slice(0, 6),
    createdAt: Date.now(),
    mode: options.activeMode,
    customModeId: options.activeCustomModeId ?? null,
    customModeName: templateMsg.customModeName ?? null,
    isStreaming: false,
    error: null,
    toolSteps: [],
    proposedEdits: [],
    isCompactionCheckpoint: true,
  };

  const afterScoped = [checkpointBase, ...toKeep];
  const afterTokens = afterScoped.reduce(
    (sum, m) => sum + estimateMessageTokens(m).total,
    0
  );

  // Never replace if compaction wouldn't actually save tokens
  if (afterTokens >= beforeTokens) {
    return { didCompact: false, messages: allMessages, stats: null };
  }

  const savedTokens = beforeTokens - afterTokens;
  const savedPercent = Math.round((savedTokens / Math.max(1, beforeTokens)) * 1000) / 10;
  const endMs = typeof performance !== "undefined" ? performance.now() : Date.now();

  const stats: CompactionStats = {
    beforeTokens,
    afterTokens,
    savedTokens,
    savedPercent,
    compactedMessageCount: toCompact.length,
    keptMessageCount: toKeep.length,
    preservedFilesCount: files.length,
    preservedErrorsCount: errors.length,
    maskedToolStepsCount,
    durationMs: Math.max(0.1, Math.round((endMs - startMs) * 100) / 100),
    timestamp: Date.now(),
    ...(cleanFocus ? { focusNote: cleanFocus } : {}),
  };

  checkpointBase.compactionStats = stats;

  // Reconstruct full message array preserving non-active-mode messages in order
  const scopedIndexSet = new Set(scopedIndices);
  const firstScopedIdx = scopedIndices[0];
  const rebuilt: T[] = [];
  let insertedScoped = false;

  for (let i = 0; i < allMessages.length; i++) {
    if (i === firstScopedIdx && !insertedScoped) {
      rebuilt.push(checkpointBase as T, ...toKeep);
      insertedScoped = true;
    }
    if (!scopedIndexSet.has(i)) {
      rebuilt.push(allMessages[i]);
    }
  }

  return {
    didCompact: true,
    messages: rebuilt,
    stats,
  };
}
