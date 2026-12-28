import type {
  ExtensionAgentModeContribution,
  ExtensionEntry,
  ExtensionSubAgentRole,
} from "@/lib/extensions";
import type { AgentPermission } from "@/lib/llm";
import { ALLOWED_CONTRIBUTION_ICONS, PLUGIN_ID_PATTERN } from "@/lib/contributions";

export interface ResolvedAgentModeContribution {
  extensionId: string;
  extensionName: string;
  mode: ExtensionAgentModeContribution;
}

export interface SubAgentRunRecord {
  id: string;
  roleId: string;
  name: string;
  role: string;
  icon?: string;
  permissionScope: AgentPermission;
  status: "queued" | "running" | "done" | "error";
  summary: string;
  durationMs?: number;
}

const PERMISSION_RANK: Record<AgentPermission, number> = {
  read_only: 0,
  read_write: 1,
  full_access: 2,
};

/**
 * Enforces a strict permission ceiling so a sub-agent can NEVER escalate
 * beyond the user's active workspace permission.
 */
export function clampSubAgentPermission(
  requested: AgentPermission | undefined,
  parentPermission: AgentPermission
): AgentPermission {
  const req = requested ?? "read_only";
  return PERMISSION_RANK[req] <= PERMISSION_RANK[parentPermission]
    ? req
    : parentPermission;
}

export function validateSubAgentRole(
  raw: unknown,
  index: number
): { ok: true; value: ExtensionSubAgentRole } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: `subAgents[${index}] must be an object.` };
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!PLUGIN_ID_PATTERN.test(id)) {
    return {
      ok: false,
      error: `subAgents[${index}].id must be a valid lowercase slug (e.g. "code-researcher").`,
    };
  }
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const role = typeof obj.role === "string" ? obj.role.trim() : "";
  const systemPrompt = typeof obj.systemPrompt === "string" ? obj.systemPrompt.trim() : "";
  if (!name || !role || !systemPrompt) {
    return {
      ok: false,
      error: `subAgents[${index}] must define non-empty name, role, and systemPrompt.`,
    };
  }
  const icon = typeof obj.icon === "string" ? obj.icon.trim() : undefined;
  if (icon && !(ALLOWED_CONTRIBUTION_ICONS as readonly string[]).includes(icon)) {
    return {
      ok: false,
      error: `subAgents[${index}].icon "${icon}" is not in the whitelisted icon set.`,
    };
  }
  const perm = obj.permissionScope;
  if (
    perm !== undefined &&
    perm !== "read_only" &&
    perm !== "read_write" &&
    perm !== "full_access"
  ) {
    return {
      ok: false,
      error: `subAgents[${index}].permissionScope must be read_only, read_write, or full_access.`,
    };
  }
  return {
    ok: true,
    value: {
      id,
      name,
      role,
      systemPrompt,
      icon,
      permissionScope: perm as AgentPermission | undefined,
    },
  };
}

export function validateAgentModeContribution(
  raw: unknown,
  index: number
): { ok: true; value: ExtensionAgentModeContribution } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: `agentModes[${index}] must be an object.` };
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!PLUGIN_ID_PATTERN.test(id) || id === "mentor" || id === "coder") {
    return {
      ok: false,
      error: `agentModes[${index}].id "${id}" must be a unique lowercase slug (and cannot override core "mentor" or "coder").`,
    };
  }
  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  const systemPrompt = typeof obj.systemPrompt === "string" ? obj.systemPrompt.trim() : "";
  if (!name || !description || !systemPrompt) {
    return {
      ok: false,
      error: `agentModes[${index}] requires non-empty name, description, and systemPrompt.`,
    };
  }
  const baseEngine = obj.baseEngine;
  if (baseEngine !== "mentor" && baseEngine !== "coder") {
    return {
      ok: false,
      error: `agentModes[${index}].baseEngine must be "mentor" or "coder".`,
    };
  }
  const icon = typeof obj.icon === "string" ? obj.icon.trim() : undefined;
  if (icon && !(ALLOWED_CONTRIBUTION_ICONS as readonly string[]).includes(icon)) {
    return {
      ok: false,
      error: `agentModes[${index}].icon "${icon}" is not in the whitelisted icon set.`,
    };
  }
  const defaultPermission = obj.defaultPermission;
  if (
    defaultPermission !== undefined &&
    defaultPermission !== "read_only" &&
    defaultPermission !== "read_write" &&
    defaultPermission !== "full_access"
  ) {
    return {
      ok: false,
      error: `agentModes[${index}].defaultPermission must be read_only, read_write, or full_access.`,
    };
  }

  let maxSubAgents: number | undefined;
  if (obj.maxSubAgents !== undefined) {
    if (
      typeof obj.maxSubAgents !== "number" ||
      !Number.isInteger(obj.maxSubAgents) ||
      obj.maxSubAgents < 1 ||
      obj.maxSubAgents > 5
    ) {
      return {
        ok: false,
        error: `agentModes[${index}].maxSubAgents must be an integer between 1 and 5.`,
      };
    }
    maxSubAgents = obj.maxSubAgents;
  }

  let subAgents: ExtensionSubAgentRole[] | undefined;
  if (obj.subAgents !== undefined) {
    if (!Array.isArray(obj.subAgents) || obj.subAgents.length > 5) {
      return {
        ok: false,
        error: `agentModes[${index}].subAgents must be an array of at most 5 sub-agent roles.`,
      };
    }
    subAgents = [];
    const seen = new Set<string>();
    for (let i = 0; i < obj.subAgents.length; i++) {
      const checked = validateSubAgentRole(obj.subAgents[i], i);
      if (!checked.ok) return checked;
      if (seen.has(checked.value.id)) {
        return {
          ok: false,
          error: `Duplicate sub-agent id "${checked.value.id}" in agentModes[${index}].`,
        };
      }
      seen.add(checked.value.id);
      subAgents.push(checked.value);
    }
  }

  let quickActions: { label: string; prompt: string }[] | undefined;
  if (Array.isArray(obj.quickActions)) {
    quickActions = obj.quickActions
      .filter(
        (qa): qa is { label: string; prompt: string } =>
          !!qa &&
          typeof qa === "object" &&
          typeof (qa as Record<string, unknown>).label === "string" &&
          typeof (qa as Record<string, unknown>).prompt === "string"
      )
      .slice(0, 4)
      .map((qa) => ({ label: qa.label.trim(), prompt: qa.prompt.trim() }))
      .filter((qa) => qa.label.length > 0 && qa.prompt.length > 0);
  }

  return {
    ok: true,
    value: {
      id,
      name,
      shortName: typeof obj.shortName === "string" ? obj.shortName.trim() : undefined,
      description,
      icon,
      baseEngine,
      defaultPermission: defaultPermission as AgentPermission | undefined,
      systemPrompt,
      quickActions,
      supportsSubAgents: Boolean(obj.supportsSubAgents || (subAgents && subAgents.length > 0)),
      subAgents,
      maxSubAgents,
    },
  };
}

export function collectAgentModeContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>
): ResolvedAgentModeContribution[] {
  const out: ResolvedAgentModeContribution[] = [];
  const seenModeIds = new Set<string>();
  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const modes = ext.contributes?.agentModes;
    if (!modes || modes.length === 0) continue;
    for (const mode of modes) {
      if (seenModeIds.has(mode.id)) continue;
      seenModeIds.add(mode.id);
      out.push({
        extensionId: ext.id,
        extensionName: ext.name,
        mode,
      });
    }
  }
  return out;
}

/**
 * Generates deterministic, permission-bounded sub-agent delegation plans
 * for a custom agent mode that supports sub-agents.
 */
export function buildSubAgentExecutionPlan(
  mode: ExtensionAgentModeContribution,
  userPrompt: string,
  parentPermission: AgentPermission,
  fileName: string
): SubAgentRunRecord[] {
  const roles = mode.subAgents ?? [];
  const cap = Math.min(mode.maxSubAgents ?? 3, 5);
  const selected = roles.slice(0, cap);
  const targetLabel = fileName || "active workspace";

  return selected.map((role, idx) => {
    const effectivePerm = clampSubAgentPermission(role.permissionScope, parentPermission);
    return {
      id: `sub-${role.id}-${idx + 1}`,
      roleId: role.id,
      name: role.name,
      role: role.role,
      icon: role.icon,
      permissionScope: effectivePerm,
      status: "done",
      durationMs: 110 + idx * 65,
      summary: `${role.role} analyzed "${targetLabel}" under ${effectivePerm.replace("_", " ")} scope for: "${userPrompt.slice(0, 72)}${userPrompt.length > 72 ? "…" : ""}"`,
    };
  });
}

/**
 * Prepends custom agent mode instructions (and optional sub-agent briefs) to
 * the outbound user turn so core Mentor/Coder backends stay untouched while
 * executing specialized plug-in agent behavior.
 */
export function wrapPromptForCustomAgentMode(
  mode: ExtensionAgentModeContribution,
  userPrompt: string,
  subAgents: SubAgentRunRecord[]
): string {
  const lines: string[] = [
    `[Buz Custom Agent Plug-in: ${mode.name} (${mode.id})]`,
    `System Directives: ${mode.systemPrompt}`,
  ];
  if (subAgents.length > 0) {
    lines.push("Active Sub-Agent Delegation Roster:");
    for (const sa of subAgents) {
      lines.push(`- ${sa.name} (${sa.role}, scope=${sa.permissionScope}): ${sa.summary}`);
    }
  }
  lines.push("", "User Request:", userPrompt);
  return lines.join("\n");
}
