import { describe, expect, it } from "vitest";
import {
  assessCreatorRisk,
  extractCreatorProposals,
  isCoreProtectedTarget,
  isCreatorConversationalPrompt,
  rollbackCreatorHotReload,
  runCreatorSixStageHotReload,
  synthesizeCreatorProposalFromPrompt,
  type CreatorRuntimeBridge,
} from "@/lib/creatorMode";
import { BUZ_DARK_ZINC_THEME } from "@/lib/themeContract";

function makeMockBridge() {
  let activeTheme = "buz-dark-zinc";
  let activeCustomMode: string | null = null;
  const installedThemes = new Set<string>();
  const installedPlugins = new Set<string>();
  const notices: string[] = [];

  const bridge: CreatorRuntimeBridge = {
    getActiveThemeId: () => activeTheme,
    getActiveCustomModeId: () => activeCustomMode,
    getParentPermission: () => "read_only",
    installAndActivateTheme: async (raw) => {
      const id = (raw as { id: string }).id;
      installedThemes.add(id);
      activeTheme = id;
      return { ok: true, themeId: id };
    },
    deleteThemeAndRestore: async (themeId, restoreThemeId) => {
      installedThemes.delete(themeId);
      activeTheme = restoreThemeId;
    },
    installPlugin: async (raw) => {
      const id = (raw as { id: string }).id;
      installedPlugins.add(id);
      return { ok: true, pluginId: id };
    },
    deletePlugin: async (pluginId) => {
      installedPlugins.delete(pluginId);
    },
    activateCustomAgentMode: (modeId) => {
      activeCustomMode = modeId;
    },
    showNotice: (_title, text) => {
      notices.push(text);
    },
  };

  return {
    bridge,
    getState: () => ({ activeTheme, activeCustomMode, installedThemes, installedPlugins, notices }),
  };
}

describe("Phase 5: Creator Mode & 6-Stage Atomic Hot-Reload", () => {
  it("enforces core-protection guardrails against core files and built-in IDs", () => {
    const coreFileHit = isCoreProtectedTarget({
      id: "bad-core",
      kind: "ui-plugin",
      title: "Patch Rust",
      summary: "Attempt core edit",
      risk: "high",
      requiresDoubleConfirm: true,
      targetCoreFiles: ["src-tauri/src/lib.rs"],
      payload: { id: "my-plugin" },
    });
    expect(coreFileHit).toContain("Blocked");

    const builtinOverwrite = isCoreProtectedTarget({
      id: "bad-theme",
      kind: "theme",
      title: "Overwrite Dark Zinc",
      summary: "Attempt overwrite",
      risk: "low",
      requiresDoubleConfirm: false,
      payload: { id: "buz-dark-zinc" },
    });
    expect(builtinOverwrite).toContain("Blocked");
  });

  it("enforces 2-step confirmation strictly on high-risk layout overhauls", () => {
    expect(assessCreatorRisk("theme")).toEqual({ risk: "low", requiresDoubleConfirm: false });
    expect(assessCreatorRisk("ui-plugin")).toEqual({ risk: "medium", requiresDoubleConfirm: false });
    expect(assessCreatorRisk("agent-plugin")).toEqual({ risk: "medium", requiresDoubleConfirm: false });
    expect(assessCreatorRisk("layout-theme")).toEqual({ risk: "high", requiresDoubleConfirm: true });
  });

  it("runs all 6 atomic stages for a custom theme and supports 1-click rollback", async () => {
    const { bridge, getState } = makeMockBridge();
    const { proposal } = synthesizeCreatorProposalFromPrompt("Build a warm desert gold theme");
    const result = await runCreatorSixStageHotReload(proposal, bridge);

    expect(result.ok).toBe(true);
    expect(result.stages).toHaveLength(6);
    expect(result.stages.every((s) => s.status === "passed")).toBe(true);
    expect(getState().activeTheme).toBe("creator-desert-gold");

    // 1-click Rollback
    await rollbackCreatorHotReload(result.snapshot!, bridge);
    expect(getState().activeTheme).toBe("buz-dark-zinc");
    expect(getState().installedThemes.has("creator-desert-gold")).toBe(false);
  });

  it("halts at Stage 2/3 when a theme fails WCAG 4.5:1 contrast without touching IDE state", async () => {
    const { bridge, getState } = makeMockBridge();
    const badContrastTheme = {
      ...BUZ_DARK_ZINC_THEME,
      id: "creator-unreadable",
      name: "Unreadable",
      colors: {
        ...BUZ_DARK_ZINC_THEME.colors,
        background: "0 0% 10%",
        foreground: "0 0% 14%", // terrible contrast!
      },
    };
    const result = await runCreatorSixStageHotReload(
      {
        id: "prop-bad",
        kind: "theme",
        title: "Bad Contrast",
        summary: "Should fail contrast check",
        risk: "low",
        requiresDoubleConfirm: false,
        payload: badContrastTheme,
      },
      bridge
    );
    expect(result.ok).toBe(false);
    expect(getState().activeTheme).toBe("buz-dark-zinc");
  });

  it("parses <buz_creator_proposal> blocks cleanly and runs 6-stage hot-reload for agent plug-ins", async () => {
    const { proposal } = synthesizeCreatorProposalFromPrompt("Build a Performance Profiler agent with sub-agents");
    const raw = `Here is your agent:\n<buz_creator_proposal>${JSON.stringify(proposal)}</buz_creator_proposal>`;
    const extracted = extractCreatorProposals(raw);
    expect(extracted.cleanText).toBe("Here is your agent:");
    expect(extracted.proposals).toHaveLength(1);

    const { bridge, getState } = makeMockBridge();
    const res = await runCreatorSixStageHotReload(extracted.proposals[0], bridge);
    expect(res.ok).toBe(true);
    expect(getState().installedPlugins.has("creator-perf-profiler")).toBe(true);
  });

  it("distinguishes conversational greetings/questions from explicit Creator build requests", () => {
    expect(isCreatorConversationalPrompt("من انت ووش تقدر تسوي")).toBe(true);
    expect(isCreatorConversationalPrompt("who are you?")).toBe(true);
    expect(isCreatorConversationalPrompt("السلام عليكم")).toBe(true);
    expect(isCreatorConversationalPrompt("سو لي ثيم أزرق داكن")).toBe(false);
    expect(isCreatorConversationalPrompt("Build a Focus Timer toolbar button")).toBe(false);
  });
});
