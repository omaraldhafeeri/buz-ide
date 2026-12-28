import {
  BUZ_LIGHT_ZINC_THEME,
  BUZ_DARK_ZINC_THEME,
  BUZ_THEME_CONTRACT_VERSION,
  computeHslContrastRatio,
  validateThemeManifest,
  type BuzThemeManifest,
} from "@/lib/themeContract";
import {
  ALLOWED_CONTRIBUTION_ICONS,
  validateCustomPluginManifest,
} from "@/lib/contributions";
import {
  assessCreatorRisk,
  CORE_PROTECTED_PATHS,
  createInitialStages,
  isCoreProtectedTarget,
  type CreatorProposal,
  type CreatorProposalKind,
  type CreatorRiskTier,
  type CreatorStageResult,
} from "@/lib/creatorMode";

export const MAX_CREATOR_REPAIR_ATTEMPTS = 2;

export const ALLOWED_CREATOR_COMMAND_ACTIONS = [
  "buz.livePreview.toggle",
  "buz.terminal.toggle",
  "buz.settings.open",
  "buz.settings.appearance",
  "buz.editor.splitHorizontal",
  "buz.git.open",
  "buz.theme.cycle",
  "buz.agentMode.select",
  "buz.notify",
] as const;

export const ALLOWED_CREATOR_ICONS = ALLOWED_CONTRIBUTION_ICONS;

const CREATOR_ICON_ALIASES: Record<string, (typeof ALLOWED_CONTRIBUTION_ICONS)[number]> = {
  settings: "wrench",
  cog: "wrench",
  gear: "wrench",
  split: "columns",
  "columns-2": "columns",
  bot: "sparkles",
  ai: "sparkles",
  cpu: "sparkles",
  wand: "sparkles",
  info: "compass",
  search: "compass",
  play: "rocket",
  fire: "flame",
};

function normalizeCreatorIcon(raw: unknown): (typeof ALLOWED_CONTRIBUTION_ICONS)[number] {
  if (typeof raw !== "string") return "sparkles";
  const key = raw.trim().toLowerCase();
  if ((ALLOWED_CONTRIBUTION_ICONS as readonly string[]).includes(key)) {
    return key as (typeof ALLOWED_CONTRIBUTION_ICONS)[number];
  }
  return CREATOR_ICON_ALIASES[key] ?? "sparkles";
}

export interface CreatorLiveRuntimeSnapshot {
  activeThemeId: string;
  activeThemeName: string;
  activeThemeAppearance: "dark" | "light";
  customThemes: Array<{ id: string; name: string; appearance: "dark" | "light" }>;
  customPlugins: Array<{ id: string; name: string; category: string }>;
  enabledPluginIds: string[];
  modelLabel?: string;
}

export interface CreatorPreValidationResult {
  valid: boolean;
  errors: string[];
  failureSignature: string;
  stages: CreatorStageResult[];
}

/**
 * Pre-flight Core Boundary Guard: catches direct attempts to edit protected Buz
 * IDE core files BEFORE spending LLM tokens.
 */
export function detectCoreModificationRequest(prompt: string): string | null {
  const lower = prompt.toLowerCase();
  const matchedCorePath = CORE_PROTECTED_PATHS.find((p) =>
    lower.includes(p.toLowerCase())
  );
  if (matchedCorePath) {
    return `Blocked by Core Boundary Guard: Creator Mode cannot modify protected core file "${matchedCorePath}". Ask Creator Mode to build a sandboxed theme, UI plug-in, or custom agent mode instead.`;
  }
  const coreIntentPatterns = [
    /\bsrc-tauri\//i,
    /\bedit\s+(the\s+)?buz\s+core\b/i,
    /\bmodify\s+(the\s+)?buz\s+core\b/i,
    /تعديل\s+(ملفات\s+)?النواة/,
    /عدّل\s+النواة/,
    /عدل\s+النواة/,
  ];
  if (coreIntentPatterns.some((rx) => rx.test(prompt))) {
    return "Blocked by Core Boundary Guard: Creator Mode is isolated from Buz IDE core files (src-tauri/, App.tsx, core stores). Describe the theme, toolbar button, or custom agent you want and Creator Mode will build it safely as a hot-reloadable plug-in.";
  }
  return null;
}

/**
 * Builds the complete, token-efficient Buz Contract Reference + Live IDE State
 * Snapshot injected into every live LLM Creator Mode turn (inspired by DeepSeek
 * Harness runtime inspection and Pi self-aware extension APIs).
 */
export function buildCreatorUserEnvelope(
  userPrompt: string,
  snapshot: CreatorLiveRuntimeSnapshot
): string {
  const customThemesSummary =
    snapshot.customThemes.length > 0
      ? snapshot.customThemes
          .map((t) => `${t.id} ("${t.name}", ${t.appearance})`)
          .join(", ")
      : "none";
  const customPluginsSummary =
    snapshot.customPlugins.length > 0
      ? snapshot.customPlugins
          .map((p) => `${p.id} ("${p.name}", ${p.category})`)
          .join(", ")
      : "none";

  return [
    "=== BUZ CREATOR CONTRACT & LIVE RUNTIME CONTEXT ===",
    `Active Theme: ${snapshot.activeThemeId} ("${snapshot.activeThemeName}", ${snapshot.activeThemeAppearance})`,
    `Existing Custom Themes (may reuse ID to edit in place): ${customThemesSummary}`,
    `Existing Custom Plug-ins (may reuse ID to edit in place): ${customPluginsSummary}`,
    `Built-in Protected IDs (NEVER overwrite): buz-dark-zinc, buz-light-zinc, buz-live-preview`,
    "",
    "DECISION RULE (READ FIRST):",
    "- CASE 1 — CONVERSATION / QUESTIONS / BRAINSTORMING (e.g. greetings, 'who are you?', 'what can you do?', 'من انت؟', 'وش تقدر تسوي؟', asking about current themes/plug-ins, or general questions): Answer naturally and concisely in plain Markdown in the user's language. DO NOT emit <buz_creator_proposal> and DO NOT emit any JSON block or invent an unrequested theme/plug-in.",
    "- CASE 2 — EXPLICIT BUILD / CREATE / MODIFY REQUEST: Write a concise 1-3 sentence explanation in the user's language, then emit EXACTLY ONE JSON block wrapped in:",
    "<buz_creator_proposal>{...}</buz_creator_proposal>",
    'Top-level JSON keys: { "id": "prop-<slug>", "kind": "theme" | "layout-theme" | "ui-plugin" | "agent-plugin", "title": "...", "summary": "...", "risk": "low" | "medium" | "high", "payload": { ... } }',
    "",
    "SCHEMA A — THEME / LAYOUT-THEME (Buz Theme Contract v1.0):",
    '- Use kind="layout-theme" and risk="high" whenever changing UI radius/spacing/geometry significantly; otherwise kind="theme" and risk="low".',
    '- payload keys: { "schemaVersion": "1.0", "id": "custom-<slug>", "name": "...", "author": "Buz Creator Mode", "description": "...", "appearance": "dark"|"light", "colors": { "background", "foreground", "card", "cardForeground", "popover", "popoverForeground", "primary", "primaryForeground", "secondary", "secondaryForeground", "muted", "mutedForeground", "accent", "accentForeground", "border", "input", "ring" }, "layout": { "radius": "0.5rem" } }',
    '- CRITICAL: Every value in payload.colors MUST be an HSL triplet string like "222 47% 11%" (NO #hex, NO hsl()).',
    "- CRITICAL: WCAG AA contrast >= 4.5:1 is strictly enforced for foreground/background AND primaryForeground/primary.",
    "",
    "SCHEMA B — UI PLUG-IN (kind='ui-plugin', risk='medium'):",
    '- payload keys: { "id": "<slug>", "name": "...", "subtitle": "...", "category": "tool"|"theme", "version": "1.0.0", "description": "...", "contributes": { "commands": [...], "toolbarButtons": [...], "statusBarItems": [...] } }',
    '- contributes.commands items: { "id": "my.cmd", "title": "Label", "action": "<ALLOWED ACTION>", "payload": "optional text for buz.notify" }',
    `- Allowed command actions ONLY: ${ALLOWED_CREATOR_COMMAND_ACTIONS.join(", ")}`,
    `- Allowed icon names ONLY: ${ALLOWED_CREATOR_ICONS.join(", ")}`,
    '- contributes.toolbarButtons items: { "id": "btn-slug", "command": "my.cmd", "title": "Tooltip", "icon": "wrench", "location": "header-right"|"editor-title", "order": 30, "when": "always" }',
    '- CRITICAL: Every toolbarButton.command MUST match the "id" of a command declared in contributes.commands above (NOT an action name directly).',
    "",
    "SCHEMA C — CUSTOM AGENT / SUB-AGENT PLUG-IN (kind='agent-plugin', risk='medium'):",
    '- payload keys: { "id": "<slug>-agent", "name": "...", "subtitle": "...", "category": "agent", "version": "1.0.0", "description": "...", "contributes": { "agentModes": [{ "id", "name", "shortName", "description", "icon", "baseEngine": "mentor"|"coder", "defaultPermission": "read_only"|"read_write", "supportsSubAgents": true|false, "maxSubAgents": 1..4, "systemPrompt": "...", "quickActions": [{ "label", "prompt" }], "subAgents": [{ "id", "name", "role", "icon", "permissionScope": "read_only"|"read_write", "systemPrompt": "..." }] }] } }',
    "",
    "=== USER REQUEST ===",
    userPrompt,
  ].join("\n");
}

/**
 * Hydrates a partial theme payload from a live LLM with safe baseline defaults
 * (editor/terminal/layout/missing color tokens) while preserving every explicit
 * color the LLM chose, so small/local models succeed reliably without schema drift.
 */
export function hydrateThemePayload(
  rawPayload: Record<string, unknown>
): Record<string, unknown> {
  const appearance = rawPayload.appearance === "light" ? "light" : "dark";
  const base: BuzThemeManifest =
    appearance === "light" ? BUZ_LIGHT_ZINC_THEME : BUZ_DARK_ZINC_THEME;

  const rawColors =
    rawPayload.colors && typeof rawPayload.colors === "object"
      ? (rawPayload.colors as Record<string, unknown>)
      : {};
  const mergedColors: Record<string, unknown> = { ...base.colors };
  for (const [k, v] of Object.entries(rawColors)) {
    if (typeof v === "string" && v.trim()) {
      mergedColors[k] = v.trim();
    }
  }

  const rawSyntax =
    rawPayload.syntax && typeof rawPayload.syntax === "object"
      ? (rawPayload.syntax as Record<string, unknown>)
      : {};
  const rawTerminal =
    rawPayload.terminal && typeof rawPayload.terminal === "object"
      ? (rawPayload.terminal as Record<string, unknown>)
      : {};
  const rawLayout =
    rawPayload.layout && typeof rawPayload.layout === "object"
      ? (rawPayload.layout as Record<string, unknown>)
      : {};

  return {
    ...base,
    ...rawPayload,
    schemaVersion: BUZ_THEME_CONTRACT_VERSION,
    appearance,
    author:
      typeof rawPayload.author === "string" && rawPayload.author.trim()
        ? rawPayload.author.trim()
        : "Buz Creator Mode",
    colors: mergedColors,
    syntax: { ...base.syntax, ...rawSyntax },
    terminal: { ...base.terminal, ...rawTerminal },
    layout: { ...base.layout, ...rawLayout },
  };
}

/**
 * Hydrates a UI or Agent plug-in payload from a live LLM:
 * - Normalizes icon aliases to strictly whitelisted contribution icons.
 * - Auto-synthesizes a matching `contributes.commands` entry ONLY when a
 *   toolbarButton/statusBarItem directly references an already-allowlisted
 *   built-in action (e.g. `buz.settings.open`), preserving strict Zero-Trust
 *   rejection of any unknown or disallowed action.
 */
export function hydratePluginPayload(
  rawPayload: Record<string, unknown>,
  kind: "ui-plugin" | "agent-plugin"
): Record<string, unknown> {
  const rawContributes =
    rawPayload.contributes &&
    typeof rawPayload.contributes === "object" &&
    !Array.isArray(rawPayload.contributes)
      ? ({ ...(rawPayload.contributes as Record<string, unknown>) } as Record<
          string,
          unknown
        >)
      : null;

  if (!rawContributes) {
    return {
      version: "1.0.0",
      category: kind === "agent-plugin" ? "agent" : "tool",
      ...rawPayload,
    };
  }

  const commands: Array<Record<string, unknown>> = Array.isArray(
    rawContributes.commands
  )
    ? rawContributes.commands
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map((c) => ({
          ...c,
          ...(typeof c.icon === "string" ? { icon: normalizeCreatorIcon(c.icon) } : {}),
        }))
    : [];

  const ensureCommandForAllowedAction = (cmdRef: unknown, fallbackTitle: string) => {
    if (typeof cmdRef !== "string") return;
    const trimmed = cmdRef.trim();
    if (!trimmed) return;
    const alreadyExists = commands.some(
      (c) => typeof c.id === "string" && c.id.trim() === trimmed
    );
    if (
      !alreadyExists &&
      (ALLOWED_CREATOR_COMMAND_ACTIONS as readonly string[]).includes(trimmed)
    ) {
      commands.push({
        id: trimmed,
        title: fallbackTitle || trimmed,
        action: trimmed,
      });
    }
  };

  if (Array.isArray(rawContributes.toolbarButtons)) {
    rawContributes.toolbarButtons = rawContributes.toolbarButtons.map((b) => {
      if (!b || typeof b !== "object") return b;
      const btn = b as Record<string, unknown>;
      ensureCommandForAllowedAction(
        btn.command,
        typeof btn.title === "string" ? btn.title : "Run Action"
      );
      return {
        ...btn,
        icon: normalizeCreatorIcon(btn.icon),
      };
    });
  }

  if (Array.isArray(rawContributes.statusBarItems)) {
    rawContributes.statusBarItems = rawContributes.statusBarItems.map((s) => {
      if (!s || typeof s !== "object") return s;
      const item = s as Record<string, unknown>;
      ensureCommandForAllowedAction(
        item.command,
        typeof item.text === "string" ? item.text : "Run Action"
      );
      return {
        ...item,
        ...(typeof item.icon === "string" ? { icon: normalizeCreatorIcon(item.icon) } : {}),
      };
    });
  }

  if (Array.isArray(rawContributes.agentModes)) {
    rawContributes.agentModes = rawContributes.agentModes.map((am) => {
      if (!am || typeof am !== "object") return am;
      const modeObj = am as Record<string, unknown>;
      const subAgents = Array.isArray(modeObj.subAgents)
        ? modeObj.subAgents.map((sa) =>
            sa && typeof sa === "object"
              ? {
                  ...(sa as Record<string, unknown>),
                  icon: normalizeCreatorIcon((sa as Record<string, unknown>).icon),
                }
              : sa
          )
        : modeObj.subAgents;
      return {
        ...modeObj,
        icon: normalizeCreatorIcon(modeObj.icon),
        subAgents,
      };
    });
  }

  if (commands.length > 0) {
    rawContributes.commands = commands;
  }

  return {
    version: "1.0.0",
    category: kind === "agent-plugin" ? "agent" : "tool",
    ...rawPayload,
    contributes: rawContributes,
  };
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

function normalizeParsedProposal(parsed: Record<string, unknown>): CreatorProposal | null {
  const kind = parsed.kind as CreatorProposalKind;
  if (
    kind !== "theme" &&
    kind !== "layout-theme" &&
    kind !== "ui-plugin" &&
    kind !== "agent-plugin"
  ) {
    return null;
  }
  const riskInfo = assessCreatorRisk(kind);
  const risk: CreatorRiskTier =
    parsed.risk === "high" || riskInfo.risk === "high"
      ? "high"
      : parsed.risk === "medium"
      ? "medium"
      : riskInfo.risk;

  const rawPayload =
    parsed.payload && typeof parsed.payload === "object"
      ? (parsed.payload as Record<string, unknown>)
      : {};
  const payload =
    kind === "theme" || kind === "layout-theme"
      ? hydrateThemePayload(rawPayload)
      : hydratePluginPayload(rawPayload, kind);

  return {
    id:
      typeof parsed.id === "string" && parsed.id.trim()
        ? parsed.id.trim()
        : `creator-${Date.now()}`,
    kind,
    title:
      typeof parsed.title === "string" && parsed.title.trim()
        ? parsed.title.trim()
        : "Creator Proposal",
    summary:
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : "Declarative Creator Mode extension proposal.",
    risk,
    requiresDoubleConfirm: risk === "high",
    targetCoreFiles: Array.isArray(parsed.targetCoreFiles)
      ? parsed.targetCoreFiles.filter((x): x is string => typeof x === "string")
      : undefined,
    payload,
  };
}

/**
 * Robust multi-format extractor: parses <buz_creator_proposal> blocks (even if
 * the LLM wrapped JSON in ```json fences inside the tags) and falls back to
 * standalone ```json blocks containing a valid proposal object.
 */
export function extractCreatorProposalsRobust(rawText: string): {
  cleanText: string;
  proposals: CreatorProposal[];
  parseErrors: string[];
} {
  const proposals: CreatorProposal[] = [];
  const parseErrors: string[] = [];

  const tagRegex = /<buz_creator_proposal>([\s\S]*?)<\/buz_creator_proposal>/gi;
  let cleanText = rawText
    .replace(tagRegex, (_, inner: string) => {
      const candidate = stripJsonCodeFences(inner);
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        const normalized = normalizeParsedProposal(parsed);
        if (normalized) {
          proposals.push(normalized);
        } else {
          parseErrors.push(
            `Invalid proposal "kind" value: ${String(parsed.kind ?? "missing")}. Must be one of: theme, layout-theme, ui-plugin, agent-plugin.`
          );
        }
      } catch (err) {
        parseErrors.push(
          `Malformed JSON inside <buz_creator_proposal>: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      return "";
    })
    .trim();

  // Fallback for local/smaller models that emit ```json { "kind": ... } ``` without XML wrapper
  if (proposals.length === 0) {
    const fenceRegex = /```json\s*([\s\S]*?)```/gi;
    cleanText = cleanText
      .replace(fenceRegex, (fullMatch, inner: string) => {
        try {
          const parsed = JSON.parse(inner.trim()) as Record<string, unknown>;
          if (parsed && typeof parsed === "object" && "kind" in parsed && "payload" in parsed) {
            const normalized = normalizeParsedProposal(parsed);
            if (normalized) {
              proposals.push(normalized);
              return "";
            }
          }
        } catch {
          // Keep unrelated code blocks untouched
        }
        return fullMatch;
      })
      .trim();
  }

  return { cleanText, proposals, parseErrors };
}

/**
 * Runs Stages 1–3 (Core Boundary Guard, Schema & Whitelist Validation, and
 * WCAG 4.5:1 Contrast / Permission Ceiling Audit) immediately after LLM output
 * so invalid manifests are caught and auto-repaired BEFORE the user clicks Apply.
 */
export function preValidateCreatorProposal(
  proposal: CreatorProposal
): CreatorPreValidationResult {
  const stages = createInitialStages();
  const errors: string[] = [];

  // Stage 1: Core Boundary Guard
  const coreBlock = isCoreProtectedTarget(proposal);
  if (coreBlock) {
    stages[0].status = "failed";
    stages[0].detail = coreBlock;
    errors.push(coreBlock);
    return {
      valid: false,
      errors,
      failureSignature: `stage1:${coreBlock}`,
      stages,
    };
  }
  stages[0].status = "passed";
  stages[0].detail = "Core files & built-in IDs untouched";

  // Stage 2: Schema & Whitelist Validation
  const isTheme = proposal.kind === "theme" || proposal.kind === "layout-theme";
  if (isTheme) {
    const res = validateThemeManifest(proposal.payload);
    if (!res.valid) {
      const onlyContrastErrors =
        res.errors.length > 0 &&
        res.errors.every((e) => /contrast|wcag/i.test(e));
      if (onlyContrastErrors) {
        stages[1].status = "passed";
        stages[1].detail = "Theme schema structure valid";
        stages[2].status = "failed";
        stages[2].detail = res.errors[0];
        errors.push(...res.errors);
        return {
          valid: false,
          errors,
          failureSignature: `stage3-wcag:${res.errors.join("|")}`,
          stages,
        };
      }
      stages[1].status = "failed";
      stages[1].detail = res.errors[0] || "Invalid theme schema";
      errors.push(...res.errors);
      return {
        valid: false,
        errors,
        failureSignature: `stage2-theme:${res.errors.join("|")}`,
        stages,
      };
    }
    stages[1].status = "passed";
    stages[1].detail = `Schema valid (${res.theme.id}, Contract v${res.theme.schemaVersion})`;

    // Stage 3: WCAG AA >= 4.5:1 Contrast Audit
    const bodyRatio = computeHslContrastRatio(
      res.theme.colors.foreground,
      res.theme.colors.background
    );
    const primaryRatio = computeHslContrastRatio(
      res.theme.colors.primaryForeground,
      res.theme.colors.primary
    );
    if (bodyRatio < 4.5 || primaryRatio < 4.5) {
      const msg = `WCAG AA contrast failed: foreground/background=${bodyRatio.toFixed(2)}:1, primaryForeground/primary=${primaryRatio.toFixed(2)}:1 (both must be >= 4.5:1).`;
      stages[2].status = "failed";
      stages[2].detail = msg;
      errors.push(msg);
      return {
        valid: false,
        errors,
        failureSignature: `stage3-wcag:${bodyRatio < 4.5 ? "body" : ""}:${primaryRatio < 4.5 ? "primary" : ""}`,
        stages,
      };
    }
    stages[2].status = "passed";
    stages[2].detail = `WCAG AA passed (body ${bodyRatio.toFixed(1)}:1, primary ${primaryRatio.toFixed(1)}:1)`;
  } else {
    const res = validateCustomPluginManifest(proposal.payload);
    if (!res.valid) {
      stages[1].status = "failed";
      stages[1].detail = res.errors[0] || "Invalid plug-in manifest";
      errors.push(...res.errors);
      return {
        valid: false,
        errors,
        failureSignature: `stage2-plugin:${res.errors.join("|")}`,
        stages,
      };
    }
    stages[1].status = "passed";
    stages[1].detail = `Plug-in "${res.plugin.id}" schema & whitelist verified`;
    stages[2].status = "passed";
    stages[2].detail = "Sandboxed actions, icons & permission ceiling verified";
  }

  return {
    valid: true,
    errors: [],
    failureSignature: "",
    stages,
  };
}

/**
 * VeriHarness-style structured repair prompt: feeds exact validation failure
 * locations, observed errors, and admissible alternatives back to the live LLM.
 */
export function buildCreatorRepairPrompt(
  originalRequest: string,
  errors: string[],
  attempt: number
): string {
  return [
    `SELF-HEALING VALIDATION REPAIR (Attempt ${attempt}/${MAX_CREATOR_REPAIR_ATTEMPTS}):`,
    "Your previous <buz_creator_proposal> failed Buz IDE's strict pre-apply validator with these exact errors:",
    ...errors.map((e, i) => `${i + 1}. ${e}`),
    "",
    "Admissible reference values:",
    `- Allowed proposal kinds: "theme", "layout-theme", "ui-plugin", "agent-plugin"`,
    `- Theme colors MUST be HSL triplets "H S% L%" (e.g. "222 47% 11%") with WCAG contrast >= 4.5:1 for foreground/background AND primaryForeground/primary.`,
    `- For UI plug-ins: define each command in contributes.commands as { "id": "my.cmd", "title": "...", "action": "<ALLOWED ACTION>" }, and set toolbarButton.command to that exact "id" (NOT an action name directly).`,
    `- Allowed command actions: ${ALLOWED_CREATOR_COMMAND_ACTIONS.join(", ")}`,
    `- Allowed icons: ${ALLOWED_CREATOR_ICONS.join(", ")}`,
    `- Built-in IDs are protected — pick a new custom ID (e.g. "custom-<slug>").`,
    "",
    `Fix ALL errors above, write a clean 1-2 sentence explanation for the user describing what was built (do NOT talk about internal JSON repair steps), and return ONE corrected <buz_creator_proposal>{...}</buz_creator_proposal> fulfilling the user's request: "${originalRequest}"`,
  ].join("\n");
}
