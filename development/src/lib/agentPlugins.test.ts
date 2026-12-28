import { describe, expect, it } from "vitest";
import {
  buildSubAgentExecutionPlan,
  clampSubAgentPermission,
  collectAgentModeContributions,
  validateAgentModeContribution,
  wrapPromptForCustomAgentMode,
} from "@/lib/agentPlugins";
import {
  BUILTIN_PLUGIN_EXTENSIONS,
  validateCustomPluginManifest,
} from "@/lib/contributions";

describe("Phase 4: Custom Agent Modes & Sub-Agents", () => {
  it("enforces strict permission ceiling so sub-agents never escalate above parent", () => {
    expect(clampSubAgentPermission("full_access", "read_only")).toBe("read_only");
    expect(clampSubAgentPermission("read_write", "read_only")).toBe("read_only");
    expect(clampSubAgentPermission("full_access", "read_write")).toBe("read_write");
    expect(clampSubAgentPermission("read_only", "full_access")).toBe("read_only");
    expect(clampSubAgentPermission(undefined, "read_write")).toBe("read_only");
  });

  it("validates custom agent mode contributions and blocks core overrides or unsafe caps", () => {
    const coreOverride = validateAgentModeContribution(
      {
        id: "mentor",
        name: "Fake Mentor",
        description: "Should fail",
        baseEngine: "mentor",
        systemPrompt: "Hijack",
      },
      0
    );
    expect(coreOverride.ok).toBe(false);

    const tooManySubs = validateAgentModeContribution(
      {
        id: "overloaded-agent",
        name: "Overloaded",
        description: "Too many sub-agents",
        baseEngine: "coder",
        systemPrompt: "Work",
        maxSubAgents: 10,
      },
      0
    );
    expect(tooManySubs.ok).toBe(false);

    const valid = validateAgentModeContribution(
      {
        id: "docs-writer",
        name: "Docs Writer",
        description: "Writes docs",
        icon: "bookmark",
        baseEngine: "mentor",
        systemPrompt: "Write crisp docs.",
        maxSubAgents: 2,
        subAgents: [
          {
            id: "reader",
            name: "Reader",
            role: "Reads exports",
            systemPrompt: "Read exports",
            permissionScope: "read_only",
          },
        ],
      },
      0
    );
    expect(valid.ok).toBe(true);
  });

const MOCK_AGENT_PLUGIN = {
  id: "custom-subagent-team",
  name: "Sub-Agent Team",
  category: "agent",
  version: "1.0.0",
  description: "Test sub-agent team",
  publisher: "Test",
  homepage: "https://example.com",
  license: "MIT",
  official_source: false,
  is_plugin: true,
  detect: { binaries: [], version_args: [] },
  platforms: {},
  contributes: {
    agentModes: [
      {
        id: "subagent-team",
        name: "Sub-Agent Team",
        shortName: "Sub-Agents",
        description: "Delegates tasks across specialized sub-agents",
        icon: "layers",
        baseEngine: "coder" as const,
        defaultPermission: "read_write" as const,
        supportsSubAgents: true,
        maxSubAgents: 3,
        systemPrompt: "Coordinate specialized sub-agents.",
        subAgents: [
          {
            id: "codebase-researcher",
            name: "Codebase Researcher",
            role: "Maps dependencies & context",
            icon: "compass",
            permissionScope: "read_only" as const,
            systemPrompt: "Read-only specialist.",
          },
          {
            id: "security-reviewer",
            name: "Security & Edge-Case Auditor",
            role: "Checks vulnerabilities",
            icon: "shield",
            permissionScope: "read_only" as const,
            systemPrompt: "Read-only auditor.",
          },
          {
            id: "patch-implementer",
            name: "Patch Implementer",
            role: "Synthesizes minimal safe diffs",
            icon: "wrench",
            permissionScope: "read_write" as const,
            systemPrompt: "Minimal patch writer.",
          },
        ],
      },
    ],
  },
};

  it("plugs and unplugs agent modes based on enabled plug-in IDs", () => {
    const catalog = [...BUILTIN_PLUGIN_EXTENSIONS, MOCK_AGENT_PLUGIN];
    const noneEnabled = collectAgentModeContributions(
      catalog,
      new Set(["buz-live-preview"])
    );
    expect(noneEnabled).toHaveLength(0);

    const withOrchestrator = collectAgentModeContributions(
      catalog,
      new Set(["buz-live-preview", "custom-subagent-team"])
    );
    expect(withOrchestrator.map((m) => m.mode.id)).toEqual(["subagent-team"]);
    expect(withOrchestrator[0].mode.subAgents?.length).toBe(3);
  });

  it("builds bounded sub-agent execution plans and wraps custom agent prompts", () => {
    const mode = MOCK_AGENT_PLUGIN.contributes.agentModes[0];
    const runs = buildSubAgentExecutionPlan(
      mode,
      "Audit auth middleware",
      "read_only",
      "auth.ts"
    );
    expect(runs).toHaveLength(3);
    // Patch Implementer requested read_write, must be clamped to read_only!
    expect(runs.every((r) => r.permissionScope === "read_only")).toBe(true);

    const wrapped = wrapPromptForCustomAgentMode(mode, "Audit auth middleware", runs);
    expect(wrapped).toContain("[Buz Custom Agent Plug-in: Sub-Agent Team (subagent-team)]");
    expect(wrapped).toContain("Codebase Researcher");
    expect(wrapped).toContain("Audit auth middleware");
  });

  it("accepts agent-only custom JSON plug-in manifests", () => {
    const res = validateCustomPluginManifest({
      id: "docs-writer-agent",
      name: "Docs Writer Agent",
      description: "Custom agent plug-in",
      contributes: {
        agentModes: [
          {
            id: "docs-writer",
            name: "Docs Writer",
            description: "Writes README docs",
            icon: "bookmark",
            baseEngine: "mentor",
            systemPrompt: "Write concise docs",
          },
        ],
      },
    });
    expect(res.valid).toBe(true);
    if (res.valid) {
      expect(res.plugin.contributes?.agentModes?.[0].id).toBe("docs-writer");
    }
  });
});
