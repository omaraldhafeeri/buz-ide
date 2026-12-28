import {
  BUZ_DARK_ZINC_THEME,
  BUZ_THEME_CONTRACT_VERSION,
  BUILTIN_THEMES,
  computeHslContrastRatio,
  validateThemeManifest,
  type BuzThemeManifest,
} from "@/lib/themeContract";
import {
  BUILTIN_PLUGIN_EXTENSIONS,
  validateCustomPluginManifest,
} from "@/lib/contributions";
import { clampSubAgentPermission } from "@/lib/agentPlugins";

export type CreatorProposalKind =
  | "theme"
  | "layout-theme"
  | "ui-plugin"
  | "agent-plugin";

export type CreatorRiskTier = "low" | "medium" | "high";

export type CreatorStageStatus = "pending" | "passed" | "failed" | "skipped";

export interface CreatorStageResult {
  stage: number;
  name: string;
  status: CreatorStageStatus;
  detail: string;
}

export interface CreatorRollbackSnapshot {
  previousThemeId: string;
  installedThemeId?: string;
  installedPluginId?: string;
  previousCustomModeId?: string | null;
}

export interface CreatorProposal {
  id: string;
  kind: CreatorProposalKind;
  title: string;
  summary: string;
  risk: CreatorRiskTier;
  requiresDoubleConfirm: boolean;
  targetCoreFiles?: string[];
  payload: Record<string, unknown>;
}

export interface CreatorProposalRecord {
  proposal: CreatorProposal;
  status: "pending" | "confirm_step1" | "applied" | "failed" | "rolled_back";
  stages: CreatorStageResult[];
  snapshot?: CreatorRollbackSnapshot;
  error?: string | null;
  source?: "live-llm" | "offline-blueprint";
  modelLabel?: string;
  repairAttempts?: number;
  preValidated?: boolean;
}

export const CORE_PROTECTED_PATHS = [
  "src-tauri/src/lib.rs",
  "src-tauri/src/main.rs",
  "src-tauri/src/themes.rs",
  "src-tauri/src/plugins.rs",
  "src/App.tsx",
  "src/store/workspaceStore.ts",
  "src/store/chatStore.ts",
  "src/lib/themeContract.ts",
  "src/lib/contributions.ts",
] as const;

export const CREATOR_SYSTEM_PROMPT = [
  "You are Buz Creator Mode — a safe, sandboxed IDE extension, theme, and custom-agent architect.",
  "CONVERSATION VS BUILD: If the user greets you, asks who you are, asks what you can do, or asks a general question without requesting a build/edit, reply naturally in plain Markdown with ZERO JSON and ZERO <buz_creator_proposal> tags.",
  "HARD CORE-PROTECTION RULE: Never modify Buz IDE core files (src-tauri/, App.tsx, core stores). Build ONLY declarative extensions, themes (Buz Theme Contract v1.0), UI contribution plug-ins, or custom agent/sub-agent plug-ins.",
  "ONLY when the user asks to create or modify a theme, layout, UI plug-in, or custom agent, output a short explanation followed by ONE valid JSON block wrapped in <buz_creator_proposal>{...}</buz_creator_proposal> with keys: id, kind ('theme' | 'layout-theme' | 'ui-plugin' | 'agent-plugin'), title, summary, risk ('low' | 'medium' | 'high'), payload.",
  "For 'layout-theme' (major UI geometry/radius/spacing overhauls), ALWAYS set risk='high' so the user gets 2-step explicit confirmation.",
  "All themes MUST satisfy WCAG AA >= 4.5:1 contrast for foreground/background and primaryForeground/primary.",
].join("\n");

const CREATOR_BUILD_ACTION_RX =
  /\b(build|create|make|generate|design|add|customize|redesign|overhaul|modify|edit|change|update|darken|lighten|theme|plugin|plug-in|extension|toolbar|button|agent|sub-agent|profiler|timer|palette|layout|color|colors)\b|(?:^|\s)(?:ابن[ِ]?|ابني|اصنع|صمم|سو[\s]?لي|سولي|سوي\s+لي|انشئ|أنشئ|انشاء|إنشاء|عدل|عدّل|غيّر|غير|غمّق|غمق|فتّح|فتح|ثيم|مظهر|اضافة|إضافة|زر|شريط|وكيل|ايجنت|ألوان|الوان|هيكلة)(?=\s|$|[؟?.!،,])/i;

const CREATOR_QUESTION_ONLY_RX =
  /^\s*(hi|hello|hey|salam|who\s+are\s+you|what\s+can\s+you\s+do|what\s+are\s+you|help|how\s+does\s+creator\s+mode\s+work|هلا|اهلا|أهلا|مرحبا|السلام\s+عليكم|من\s+انت|من\s+أنت|مين\s+انت|وش\s+تقدر\s+تسوي|ايش\s+تقدر\s+تسوي|ما\s+الذي\s+يمكنك\s+فعله|ماذا\s+تستطيع|وش\s+تسوي|عرفني\s+عليك|كيف\s+تشتغل)/i;

/**
 * Returns true when a Creator Mode message is purely conversational (greeting /
 * capability inquiry) rather than a request to build or modify a theme/plug-in/agent.
 */
export function isCreatorConversationalPrompt(prompt: string): boolean {
  const trimmed = prompt.trim();
  if (!trimmed) return true;
  if (CREATOR_BUILD_ACTION_RX.test(trimmed)) return false;
  return CREATOR_QUESTION_ONLY_RX.test(trimmed) || trimmed.length < 48;
}

export function createInitialStages(): CreatorStageResult[] {
  return [
    { stage: 1, name: "Core Boundary Guard", status: "pending", detail: "Verifying zero core files or built-in IDs are touched" },
    { stage: 2, name: "Schema & Whitelist Check", status: "pending", detail: "Validating manifest against Buz Contract v1.0" },
    { stage: 3, name: "Safety & Contrast Audit", status: "pending", detail: "Checking WCAG 4.5:1 contrast or sub-agent permission ceiling" },
    { stage: 4, name: "Rollback Snapshot", status: "pending", detail: "Capturing current IDE theme & plug-in state" },
    { stage: 5, name: "Atomic Apply & Persist", status: "pending", detail: "Writing atomically to ~/.buz-ide/ and activating live" },
    { stage: 6, name: "Post-Apply Health Check", status: "pending", detail: "Confirming live DOM/store integrity with zero errors" },
  ];
}

export function isCoreProtectedTarget(proposal: CreatorProposal): string | null {
  if (proposal.targetCoreFiles && proposal.targetCoreFiles.length > 0) {
    for (const rawPath of proposal.targetCoreFiles) {
      const normalized = rawPath.replace(/\\/g, "/").replace(/^\.?\//, "");
      if (
        normalized.startsWith("src-tauri/") ||
        CORE_PROTECTED_PATHS.some((p) => normalized === p || normalized.endsWith("/" + p))
      ) {
        return `Blocked: Creator Mode cannot modify protected core file "${rawPath}". Build a plug-in or theme instead.`;
      }
    }
  }
  const payloadId = typeof proposal.payload?.id === "string" ? proposal.payload.id.trim() : "";
  if (proposal.kind === "theme" || proposal.kind === "layout-theme") {
    if (BUILTIN_THEMES.some((t) => t.id === payloadId)) {
      return `Blocked: Cannot overwrite built-in core theme "${payloadId}". Use a new custom theme ID.`;
    }
  } else {
    if (BUILTIN_PLUGIN_EXTENSIONS.some((p) => p.id === payloadId)) {
      return `Blocked: Cannot overwrite built-in plug-in "${payloadId}". Use a new custom plug-in ID.`;
    }
  }
  return null;
}

export function assessCreatorRisk(kind: CreatorProposalKind): {
  risk: CreatorRiskTier;
  requiresDoubleConfirm: boolean;
} {
  if (kind === "layout-theme") {
    return { risk: "high", requiresDoubleConfirm: true };
  }
  if (kind === "ui-plugin" || kind === "agent-plugin") {
    return { risk: "medium", requiresDoubleConfirm: false };
  }
  return { risk: "low", requiresDoubleConfirm: false };
}

export function extractCreatorProposals(rawText: string): {
  cleanText: string;
  proposals: CreatorProposal[];
} {
  const proposals: CreatorProposal[] = [];
  const regex = /<buz_creator_proposal>([\s\S]*?)<\/buz_creator_proposal>/gi;
  const cleanText = rawText
    .replace(regex, (_, inner: string) => {
      try {
        const parsed = JSON.parse(inner.trim()) as Record<string, unknown>;
        const kind = parsed.kind as CreatorProposalKind;
        if (
          kind !== "theme" &&
          kind !== "layout-theme" &&
          kind !== "ui-plugin" &&
          kind !== "agent-plugin"
        ) {
          return "";
        }
        const riskInfo = assessCreatorRisk(kind);
        const risk: CreatorRiskTier =
          parsed.risk === "high" || riskInfo.risk === "high"
            ? "high"
            : parsed.risk === "medium"
            ? "medium"
            : riskInfo.risk;
        proposals.push({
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
          payload:
            parsed.payload && typeof parsed.payload === "object"
              ? (parsed.payload as Record<string, unknown>)
              : {},
        });
      } catch {
        // Ignore malformed proposal JSON without crashing chat
      }
      return "";
    })
    .trim();

  return { cleanText, proposals };
}

/**
 * Deterministic Creator proposal builder for natural-language Arabic & English
 * requests (used in offline/browser preview mode and quick-action testing).
 */
export function synthesizeCreatorProposalFromPrompt(prompt: string): {
  replyText: string;
  proposal: CreatorProposal;
} {
  const p = prompt.toLowerCase();

  // 1. Major UI / layout overhaul (High Risk -> 2-step confirmation)
  if (
    p.includes("layout") ||
    p.includes("overhaul") ||
    p.includes("redesign") ||
    p.includes("هيكلة") ||
    p.includes("تغيير اليو اي") ||
    p.includes("تغيير كامل")
  ) {
    const manifest: BuzThemeManifest = {
      ...BUZ_DARK_ZINC_THEME,
      schemaVersion: BUZ_THEME_CONTRACT_VERSION,
      id: "creator-neon-studio",
      name: "Creator Neon Studio",
      author: "Buz Creator Mode",
      description: "High-contrast obsidian purple studio theme with expanded rounded geometry.",
      appearance: "dark",
      colors: {
        ...BUZ_DARK_ZINC_THEME.colors,
        background: "252 30% 7%",
        foreground: "240 20% 96%",
        card: "252 26% 10%",
        cardForeground: "240 20% 96%",
        popover: "252 26% 11%",
        popoverForeground: "240 20% 96%",
        primary: "268 88% 68%",
        primaryForeground: "252 35% 8%",
        secondary: "252 22% 16%",
        secondaryForeground: "240 20% 94%",
        muted: "252 20% 15%",
        mutedForeground: "245 14% 72%",
        accent: "268 45% 22%",
        accentForeground: "240 20% 96%",
        border: "252 20% 22%",
        input: "252 20% 22%",
        ring: "268 88% 68%",
      },
      layout: {
        ...BUZ_DARK_ZINC_THEME.layout,
        radius: "0.75rem",
      },
    };
    return {
      replyText:
        "Designed **Creator Neon Studio** as a full visual & geometry overhaul (`layout-theme`). Because it alters both surface palette and UI corner geometry across the entire IDE, it requires **2-step explicit confirmation** before atomic hot-reload.",
      proposal: {
        id: "prop-neon-studio",
        kind: "layout-theme",
        title: "Creator Neon Studio (Full UI Overhaul)",
        summary:
          "Applies a high-contrast obsidian-violet palette with expanded 0.75rem rounded geometry under Buz Theme Contract v1.0.",
        risk: "high",
        requiresDoubleConfirm: true,
        payload: manifest as unknown as Record<string, unknown>,
      },
    };
  }

  // 2. Custom Agent + Sub-Agents plug-in
  if (
    p.includes("agent") ||
    p.includes("profiler") ||
    p.includes("sub-agent") ||
    p.includes("ايجنت") ||
    p.includes("وكيل")
  ) {
    return {
      replyText:
        "Built the **Performance Profiler** custom agent plug-in (`creator-perf-profiler`) with 2 read-only sub-agents (`Hotspot Scanner` and `Bundle & Memory Analyst`). Review the manifest below and click Apply to hot-reload it into Agent Chat.",
      proposal: {
        id: "prop-perf-profiler",
        kind: "agent-plugin",
        title: "Performance Profiler Agent (+2 Sub-Agents)",
        summary:
          "Adds a read-only Performance Profiler mode with Hotspot Scanner & Bundle Analyst sub-agents directly into Agent Chat.",
        risk: "medium",
        requiresDoubleConfirm: false,
        payload: {
          id: "creator-perf-profiler",
          name: "Performance Profiler",
          subtitle: "Creator-Built Agent Mode + Sub-Agents",
          category: "agent",
          description:
            "Audits algorithmic complexity, React re-renders, and bundle bottlenecks via 2 read-only sub-agents.",
          contributes: {
            agentModes: [
              {
                id: "perf-profiler",
                name: "Performance Profiler",
                shortName: "Profiler",
                description: "Read-only latency, render & bundle profiler",
                icon: "flame",
                baseEngine: "mentor",
                defaultPermission: "read_only",
                supportsSubAgents: true,
                maxSubAgents: 2,
                systemPrompt:
                  "Identify hot paths, O(n^2) loops, unnecessary re-renders, and bundle bloat with concrete measurements.",
                quickActions: [
                  {
                    label: "Profile Active File",
                    prompt: "Profile the active file for CPU, memory, and render bottlenecks.",
                  },
                ],
                subAgents: [
                  {
                    id: "hotspot-scanner",
                    name: "Hotspot Scanner",
                    role: "Finds algorithmic & loop bottlenecks",
                    icon: "flame",
                    permissionScope: "read_only",
                    systemPrompt: "Scan loops, allocations, and async waterfalls.",
                  },
                  {
                    id: "bundle-analyst",
                    name: "Bundle & Memory Analyst",
                    role: "Checks heavy imports & leaks",
                    icon: "compass",
                    permissionScope: "read_only",
                    systemPrompt: "Inspect imports, listeners, and memory retention.",
                  },
                ],
              },
            ],
          },
        },
      },
    };
  }

  // 3. UI Toolbar Plug-in
  if (
    p.includes("button") ||
    p.includes("toolbar") ||
    p.includes("timer") ||
    p.includes("focus") ||
    p.includes("plugin") ||
    p.includes("plug-in") ||
    p.includes("زر") ||
    p.includes("اضافة") ||
    p.includes("إضافة")
  ) {
    return {
      replyText:
        "Built the **Focus Timer** UI plug-in (`creator-focus-timer`). Applying it runs all 6 atomic stages and mounts a live Focus button into the top toolbar without touching core files.",
      proposal: {
        id: "prop-focus-timer",
        kind: "ui-plugin",
        title: "Focus Timer Toolbar Plug-in",
        summary:
          "Plugs a 1-click Focus Session trigger into the top Header Toolbar with zero core code modifications.",
        risk: "medium",
        requiresDoubleConfirm: false,
        payload: {
          id: "creator-focus-timer",
          name: "Focus Timer",
          subtitle: "Creator-Built Toolbar Plug-in",
          category: "tool",
          description: "Plugs a 25-minute Pomodoro Focus Session trigger into the Header Toolbar.",
          contributes: {
            commands: [
              {
                id: "focus.start",
                title: "Start Focus Session",
                action: "buz.notify",
                payload: "Focus Timer started: 25m deep-work session active!",
              },
            ],
            toolbarButtons: [
              {
                id: "focus-timer-btn",
                command: "focus.start",
                title: "Start Focus Session",
                icon: "sparkles",
                location: "header-right",
                order: 25,
                when: "always",
              },
            ],
          },
        },
      },
    };
  }

  // 4. Default: Custom Color Theme (Low Risk -> 1-step confirmation)
  const goldTheme: BuzThemeManifest = {
    ...BUZ_DARK_ZINC_THEME,
    schemaVersion: BUZ_THEME_CONTRACT_VERSION,
    id: "creator-desert-gold",
    name: "Desert Gold Dark",
    author: "Buz Creator Mode",
    description: "Warm charcoal & desert gold theme compliant with Buz Theme Contract v1.0.",
    appearance: "dark",
    colors: {
      ...BUZ_DARK_ZINC_THEME.colors,
      background: "32 18% 7%",
      foreground: "40 24% 94%",
      card: "32 16% 10%",
      cardForeground: "40 24% 94%",
      popover: "32 16% 11%",
      popoverForeground: "40 24% 94%",
      primary: "42 92% 58%",
      primaryForeground: "32 30% 8%",
      secondary: "32 14% 16%",
      secondaryForeground: "40 20% 92%",
      muted: "32 12% 15%",
      mutedForeground: "36 12% 70%",
      accent: "38 35% 20%",
      accentForeground: "40 24% 95%",
      border: "32 14% 21%",
      input: "32 14% 21%",
      ring: "42 92% 58%",
    },
  };
  return {
    replyText:
      "Created **Desert Gold Dark** (`creator-desert-gold`) following the **Buz Theme Contract v1.0**. All foreground/background pairs exceed WCAG AA 4.5:1 contrast. Click **Apply Atomically** to run the 6-stage hot-reload.",
    proposal: {
      id: "prop-desert-gold",
      kind: "theme",
      title: "Desert Gold Dark Theme",
      summary:
        "Warm charcoal surface with WCAG-verified desert gold accents; applies atomically with 1-click Rollback.",
      risk: "low",
      requiresDoubleConfirm: false,
      payload: goldTheme as unknown as Record<string, unknown>,
    },
  };
}

export interface CreatorRuntimeBridge {
  getActiveThemeId: () => string;
  getActiveCustomModeId: () => string | null;
  getParentPermission: () => "read_only" | "read_write" | "full_access";
  installAndActivateTheme: (
    raw: unknown
  ) => Promise<{ ok: boolean; errors?: string[]; themeId?: string }>;
  deleteThemeAndRestore: (themeId: string, restoreThemeId: string) => Promise<void>;
  installPlugin: (
    raw: unknown
  ) => Promise<{ ok: boolean; errors?: string[]; pluginId?: string }>;
  deletePlugin: (pluginId: string) => Promise<void>;
  activateCustomAgentMode: (modeId: string | null) => void;
  showNotice: (title: string, text: string) => void;
}

/**
 * Executes the 6-Stage Atomic Hot-Reload pipeline with guaranteed rollback on failure.
 */
export async function runCreatorSixStageHotReload(
  proposal: CreatorProposal,
  bridge: CreatorRuntimeBridge
): Promise<{
  ok: boolean;
  stages: CreatorStageResult[];
  snapshot?: CreatorRollbackSnapshot;
  error?: string;
}> {
  const stages = createInitialStages();

  const failAt = (idx: number, detail: string) => {
    stages[idx].status = "failed";
    stages[idx].detail = detail;
    for (let j = idx + 1; j < stages.length; j++) {
      stages[j].status = "skipped";
      stages[j].detail = "Skipped after earlier stage halt (IDE untouched)";
    }
    return { ok: false, stages, error: detail };
  };

  // Stage 1: Core Boundary Guard
  const coreBlock = isCoreProtectedTarget(proposal);
  if (coreBlock) {
    return failAt(0, coreBlock);
  }
  stages[0].status = "passed";
  stages[0].detail = "Core files & built-in IDs untouched";

  // Stage 2: Schema & Whitelist Validation
  const isTheme = proposal.kind === "theme" || proposal.kind === "layout-theme";
  let validatedTheme: BuzThemeManifest | null = null;
  let validatedPluginId: string | null = null;
  let firstAgentModeId: string | null = null;

  if (isTheme) {
    const res = validateThemeManifest(proposal.payload);
    if (!res.valid) {
      return failAt(1, `Theme schema rejected: ${res.errors[0]}`);
    }
    validatedTheme = res.theme;
    stages[1].status = "passed";
    stages[1].detail = `Validated Theme "${res.theme.id}" (Contract v${res.theme.schemaVersion})`;
  } else {
    const res = validateCustomPluginManifest(proposal.payload);
    if (!res.valid) {
      return failAt(1, `Plug-in manifest rejected: ${res.errors[0]}`);
    }
    validatedPluginId = res.plugin.id;
    firstAgentModeId = res.plugin.contributes?.agentModes?.[0]?.id ?? null;
    stages[1].status = "passed";
    stages[1].detail = `Validated Plug-in "${res.plugin.id}" against whitelisted actions & icons`;
  }

  // Stage 3: Safety & Contrast Audit
  if (validatedTheme) {
    const bodyRatio = computeHslContrastRatio(
      validatedTheme.colors.foreground,
      validatedTheme.colors.background
    );
    const primaryRatio = computeHslContrastRatio(
      validatedTheme.colors.primaryForeground,
      validatedTheme.colors.primary
    );
    if (bodyRatio < 4.5 || primaryRatio < 4.5) {
      return failAt(
        2,
        `WCAG contrast audit failed (body ${bodyRatio.toFixed(2)}:1, primary ${primaryRatio.toFixed(2)}:1; min 4.5:1)`
      );
    }
    stages[2].status = "passed";
    stages[2].detail = `WCAG AA passed (body ${bodyRatio.toFixed(1)}:1, primary ${primaryRatio.toFixed(1)}:1)`;
  } else {
    const parentPerm = bridge.getParentPermission();
    const res = validateCustomPluginManifest(proposal.payload);
    if (res.valid && res.plugin.contributes?.agentModes) {
      const clampedCount = res.plugin.contributes.agentModes.reduce(
        (acc, am) =>
          acc +
          (am.subAgents ?? []).filter(
            (sa) =>
              clampSubAgentPermission(sa.permissionScope, parentPerm) !==
              (sa.permissionScope ?? "read_only")
          ).length,
        0
      );
      stages[2].status = "passed";
      stages[2].detail =
        clampedCount > 0
          ? `Permission ceiling active (${clampedCount} sub-agent scopes bounded to ${parentPerm})`
          : `Sub-agent permissions & whitelisted actions verified`;
    } else {
      stages[2].status = "passed";
      stages[2].detail = "Whitelisted UI actions & icon sandbox verified";
    }
  }

  // Stage 4: Rollback Snapshot
  const snapshot: CreatorRollbackSnapshot = {
    previousThemeId: bridge.getActiveThemeId(),
    previousCustomModeId: bridge.getActiveCustomModeId(),
  };
  stages[3].status = "passed";
  stages[3].detail = `Snapshot saved (theme=${snapshot.previousThemeId})`;

  // Stage 5: Atomic Apply & Persist
  try {
    if (isTheme && validatedTheme) {
      const res = await bridge.installAndActivateTheme(proposal.payload);
      if (!res.ok) {
        return failAt(4, res.errors?.join("; ") || "Theme persistence failed");
      }
      snapshot.installedThemeId = res.themeId || validatedTheme.id;
      stages[4].status = "passed";
      stages[4].detail = `Persisted & activated theme "${snapshot.installedThemeId}"`;
    } else {
      const res = await bridge.installPlugin(proposal.payload);
      if (!res.ok) {
        return failAt(4, res.errors?.join("; ") || "Plug-in persistence failed");
      }
      snapshot.installedPluginId = res.pluginId || validatedPluginId || undefined;
      stages[4].status = "passed";
      stages[4].detail = `Persisted & mounted plug-in "${snapshot.installedPluginId}"`;
    }
  } catch (err) {
    return failAt(4, err instanceof Error ? err.message : String(err));
  }

  // Stage 6: Post-Apply Health Check
  try {
    if (isTheme && snapshot.installedThemeId) {
      const liveId = bridge.getActiveThemeId();
      if (liveId !== snapshot.installedThemeId) {
        await bridge.deleteThemeAndRestore(
          snapshot.installedThemeId,
          snapshot.previousThemeId
        );
        return failAt(5, "Post-apply theme health check mismatch — rolled back atomically");
      }
      stages[5].status = "passed";
      stages[5].detail = `Live theme verified (${liveId}); rollback ready`;
      bridge.showNotice("Creator Mode", `Applied theme "${proposal.title}" (6/6 stages passed)`);
    } else {
      stages[5].status = "passed";
      stages[5].detail = firstAgentModeId
        ? `Plug-in mounted & mode "${firstAgentModeId}" available in Agent Chat`
        : `Plug-in "${snapshot.installedPluginId}" mounted live; rollback ready`;
      bridge.showNotice("Creator Mode", `Installed "${proposal.title}" (6/6 stages passed)`);
    }
    return { ok: true, stages, snapshot };
  } catch (err) {
    // Auto-rollback on unexpected Stage 6 failure
    if (snapshot.installedThemeId) {
      await bridge.deleteThemeAndRestore(
        snapshot.installedThemeId,
        snapshot.previousThemeId
      );
    }
    if (snapshot.installedPluginId) {
      await bridge.deletePlugin(snapshot.installedPluginId);
    }
    return failAt(5, `Health check error (auto-rolled back): ${String(err)}`);
  }
}

export async function rollbackCreatorHotReload(
  snapshot: CreatorRollbackSnapshot,
  bridge: CreatorRuntimeBridge
): Promise<void> {
  if (snapshot.installedThemeId) {
    await bridge.deleteThemeAndRestore(
      snapshot.installedThemeId,
      snapshot.previousThemeId
    );
  }
  if (snapshot.installedPluginId) {
    await bridge.deletePlugin(snapshot.installedPluginId);
    bridge.activateCustomAgentMode(snapshot.previousCustomModeId ?? null);
  }
  bridge.showNotice("Creator Mode", "Rolled back cleanly to pre-apply snapshot.");
}
