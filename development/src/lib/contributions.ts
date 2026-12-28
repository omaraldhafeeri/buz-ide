import type {
  ExtensionAgentModeContribution,
  ExtensionCommandAction,
  ExtensionCommandContribution,
  ExtensionEntry,
  ExtensionFormatterContribution,
  ExtensionMcpServerContribution,
  ExtensionStatusBarContribution,
  ExtensionToolbarContribution,
  ExtensionWhenClause,
} from "@/lib/extensions";
import { validateAgentModeContribution } from "@/lib/agentPlugins";
import {
  getBuiltinThemeById,
  validateThemeManifest,
  type BuzThemeManifest,
} from "@/lib/themeContract";

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const ALLOWED_CONTRIBUTION_ICONS = [
  "globe",
  "palette",
  "sparkles",
  "terminal",
  "zap",
  "rocket",
  "eye",
  "code",
  "git-branch",
  "layers",
  "wrench",
  "shield",
  "bug",
  "flame",
  "bookmark",
  "compass",
  "columns",
] as const;

export type ContributionIconName = (typeof ALLOWED_CONTRIBUTION_ICONS)[number];

export const ALLOWED_COMMAND_ACTIONS: ExtensionCommandAction[] = [
  "buz.livePreview.toggle",
  "buz.terminal.toggle",
  "buz.settings.open",
  "buz.settings.appearance",
  "buz.editor.splitHorizontal",
  "buz.git.open",
  "buz.theme.cycle",
  "buz.agentMode.select",
  "buz.notify",
];

const WEB_PREVIEWABLE_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".svg",
  ".vue",
  ".svelte",
]);

export function isWebPreviewableFile(filePath: string | null | undefined): boolean {
  if (!filePath) return false;
  const trimmed = filePath.trim().toLowerCase();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx < 0) return false;
  return WEB_PREVIEWABLE_EXTENSIONS.has(trimmed.slice(dotIdx));
}

export interface ContributionEvalContext {
  hasWorkspace: boolean;
  hasRootPath: boolean;
  hasActiveFile: boolean;
  isWebFile: boolean;
  livePreviewOpen: boolean;
  livePreviewPort: number | null;
  terminalOpen: boolean;
  splitActive: boolean;
  activeThemeName: string;
}

export interface ResolvedToolbarContribution {
  extensionId: string;
  extensionName: string;
  button: ExtensionToolbarContribution;
  command: ExtensionCommandContribution;
  visible: boolean;
  disabled: boolean;
  active: boolean;
  tooltip: string;
}

export interface ResolvedStatusBarContribution {
  extensionId: string;
  extensionName: string;
  item: ExtensionStatusBarContribution;
  command?: ExtensionCommandContribution;
  visible: boolean;
  active: boolean;
  label: string;
  tooltip: string;
}

/**
 * First-party plug-in extensions shipped with Buz IDE.
 * - `buz-live-preview`: enabled by default, can be disabled/re-enabled live to
 *   unplug/re-plug the Globe Live Preview button & Go Live status bar item.
 */
export const BUILTIN_PLUGIN_EXTENSIONS: ExtensionEntry[] = [
  {
    id: "buz-live-preview",
    name: "Live Preview",
    subtitle: "Hot-Reloading Local Web Preview Plug-in",
    category: "tool",
    version: "1.0.0",
    released_at: "2026-12-26",
    description:
      "Plugs a Live Preview button into the top toolbar and a Go Live indicator into the status bar for instant local HTML/CSS/JS previewing.",
    publisher: "Buz IDE Official",
    homepage: "https://buz-ide.dev/extensions/live-preview",
    license: "MIT",
    official_source: true,
    is_plugin: true,
    builtin_plugin: true,
    default_enabled: true,
    detect: { binaries: [], version_args: [] },
    platforms: {},
    contributes: {
      configuration: {
        title: "Live Preview Settings",
        properties: {
          port: {
            type: "number",
            title: "Default Server Port",
            description: "Preferred TCP port for the embedded local preview server.",
            default: 5500,
            minimum: 1024,
            maximum: 65535,
            group: "Server",
            order: 1,
          },
          autoReload: {
            type: "boolean",
            title: "Auto-Reload on File Save",
            description: "Automatically refresh the preview pane whenever workspace files are saved.",
            default: true,
            group: "Server",
            order: 2,
          },
          openOnHtmlRun: {
            type: "boolean",
            title: "Launch Preview When Running HTML",
            description: "Clicking Run on an HTML file opens Live Preview instead of the terminal.",
            default: true,
            group: "Behavior",
            order: 3,
          },
        },
      },
      commands: [
        {
          id: "buz.livePreview.toggle",
          title: "Toggle Live Preview",
          description: "Open or close the embedded local Live Preview panel.",
          icon: "globe",
          action: "buz.livePreview.toggle",
        },
      ],
      toolbarButtons: [
        {
          id: "live-preview-toolbar-btn",
          command: "buz.livePreview.toggle",
          title: "Open Live Preview",
          activeTitle: "Close Live Preview",
          icon: "globe",
          location: "header-right",
          order: 10,
          when: "isWebFile",
          requiresRootPath: true,
          activeWhen: "livePreviewOpen",
        },
      ],
      statusBarItems: [
        {
          id: "live-preview-status-btn",
          command: "buz.livePreview.toggle",
          text: "Go Live",
          activeText: "Port {{livePreviewPort}}",
          tooltip: "Toggle Live Preview Server",
          icon: "globe",
          alignment: "right",
          priority: 100,
          when: "isWebFile",
          activeWhen: "livePreviewOpen",
        },
      ],
    },
  },
];

export function getBuiltinPluginById(id: string): ExtensionEntry | undefined {
  return BUILTIN_PLUGIN_EXTENSIONS.find((p) => p.id === id);
}

export function evaluateWhenClause(
  when: ExtensionWhenClause | undefined,
  ctx: ContributionEvalContext
): boolean {
  switch (when ?? "always") {
    case "always":
      return true;
    case "hasWorkspace":
      return ctx.hasWorkspace;
    case "hasRootPath":
      return ctx.hasRootPath;
    case "hasActiveFile":
      return ctx.hasActiveFile;
    case "isWebFile":
      return ctx.isWebFile || ctx.livePreviewOpen;
    default:
      return true;
  }
}

export function evaluateActiveWhen(
  activeWhen: "livePreviewOpen" | "terminalOpen" | "splitActive" | undefined,
  ctx: ContributionEvalContext
): boolean {
  switch (activeWhen) {
    case "livePreviewOpen":
      return ctx.livePreviewOpen;
    case "terminalOpen":
      return ctx.terminalOpen;
    case "splitActive":
      return ctx.splitActive;
    default:
      return false;
  }
}

export function interpolateContributionText(
  template: string,
  ctx: ContributionEvalContext
): string {
  return template
    .replace(/\{\{livePreviewPort\}\}/g, ctx.livePreviewPort ? String(ctx.livePreviewPort) : "Live")
    .replace(/\{\{activeThemeName\}\}/g, ctx.activeThemeName || "Buz Dark Zinc");
}

export function collectToolbarContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>,
  location: "header-right" | "editor-title",
  ctx: ContributionEvalContext
): ResolvedToolbarContribution[] {
  const results: ResolvedToolbarContribution[] = [];

  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const buttons = ext.contributes?.toolbarButtons;
    if (!buttons || buttons.length === 0) continue;
    const commands = ext.contributes?.commands ?? [];

    for (const button of buttons) {
      if (button.location !== location) continue;
      const command = commands.find((c) => c.id === button.command);
      if (!command) continue;

      const visible = evaluateWhenClause(button.when, ctx);
      if (!visible) continue;

      const active = evaluateActiveWhen(button.activeWhen, ctx);
      const disabled = Boolean(button.requiresRootPath && !ctx.hasRootPath);
      const rawTitle = active && button.activeTitle ? button.activeTitle : button.title;
      const tooltip = interpolateContributionText(rawTitle, ctx);

      results.push({
        extensionId: ext.id,
        extensionName: ext.name,
        button,
        command,
        visible,
        disabled,
        active,
        tooltip,
      });
    }
  }

  return results.sort((a, b) => (a.button.order ?? 100) - (b.button.order ?? 100));
}

export function collectStatusBarContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>,
  alignment: "left" | "right",
  ctx: ContributionEvalContext
): ResolvedStatusBarContribution[] {
  const results: ResolvedStatusBarContribution[] = [];

  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const items = ext.contributes?.statusBarItems;
    if (!items || items.length === 0) continue;
    const commands = ext.contributes?.commands ?? [];

    for (const item of items) {
      if (item.alignment !== alignment) continue;
      if (!evaluateWhenClause(item.when, ctx)) continue;

      const command = item.command
        ? commands.find((c) => c.id === item.command)
        : undefined;
      const active = evaluateActiveWhen(item.activeWhen, ctx);
      const rawText = active && item.activeText ? item.activeText : item.text;
      const label = interpolateContributionText(rawText, ctx);
      const tooltip = interpolateContributionText(item.tooltip ?? label, ctx);

      results.push({
        extensionId: ext.id,
        extensionName: ext.name,
        item,
        command,
        visible: true,
        active,
        label,
        tooltip,
      });
    }
  }

  return results.sort((a, b) => (b.item.priority ?? 50) - (a.item.priority ?? 50));
}

const SAFE_COMMAND_NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const UNSAFE_ARG_METACHARS_RE = /(?:[;&|`$<>\r\n\0]|\.\.[\\/])/;
const FILE_EXT_RE = /^\.[a-z0-9]{1,12}$/i;

export function isSafeCommandToken(command: string): boolean {
  const trimmed = command.trim();
  if (!SAFE_COMMAND_NAME_RE.test(trimmed)) return false;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return false;
  return true;
}

export function validateSafeCommandArgs(args: unknown, label: string): { ok: true; args: string[] } | { ok: false; error: string } {
  if (!Array.isArray(args)) {
    return { ok: false, error: `${label} args must be an array of strings.` };
  }
  const clean: string[] = [];
  for (const item of args) {
    if (typeof item !== "string") {
      return { ok: false, error: `${label} args must contain only strings.` };
    }
    if (item.length > 256 || UNSAFE_ARG_METACHARS_RE.test(item)) {
      return { ok: false, error: `${label} arg "${item.slice(0, 40)}" contains forbidden shell metacharacters or path traversal.` };
    }
    clean.push(item);
  }
  return { ok: true, args: clean };
}

export interface ResolvedThemeContribution {
  extensionId: string;
  extensionName: string;
  theme: BuzThemeManifest;
}

export interface ResolvedMcpServerContribution {
  extensionId: string;
  extensionName: string;
  server: ExtensionMcpServerContribution;
}

export interface ResolvedFormatterContribution {
  extensionId: string;
  extensionName: string;
  formatter: ExtensionFormatterContribution;
}

export function collectThemeContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>
): ResolvedThemeContribution[] {
  const out: ResolvedThemeContribution[] = [];
  const seen = new Set<string>();
  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const themes = ext.contributes?.themes;
    if (!Array.isArray(themes)) continue;
    for (const rawTheme of themes) {
      const check = validateThemeManifest(rawTheme);
      if (!check.valid) continue;
      if (getBuiltinThemeById(check.theme.id) || seen.has(check.theme.id)) continue;
      seen.add(check.theme.id);
      out.push({
        extensionId: ext.id,
        extensionName: ext.name,
        theme: { ...check.theme, builtin: false },
      });
    }
  }
  return out;
}

export function collectMcpServerContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>
): ResolvedMcpServerContribution[] {
  const out: ResolvedMcpServerContribution[] = [];
  const seen = new Set<string>();
  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const servers = ext.contributes?.mcpServers;
    if (!Array.isArray(servers)) continue;
    for (const srv of servers) {
      if (!srv || typeof srv !== "object") continue;
      if (!PLUGIN_ID_PATTERN.test(srv.id) || seen.has(srv.id)) continue;
      if (!isSafeCommandToken(srv.command)) continue;
      const argCheck = validateSafeCommandArgs(srv.args, srv.id);
      if (!argCheck.ok) continue;
      seen.add(srv.id);
      out.push({
        extensionId: ext.id,
        extensionName: ext.name,
        server: {
          id: srv.id,
          name: srv.name,
          description: srv.description,
          command: srv.command.trim(),
          args: argCheck.args,
          envHint: srv.envHint,
        },
      });
    }
  }
  return out;
}

export function collectFormatterContributions(
  extensions: ExtensionEntry[],
  enabledIds: Set<string>
): ResolvedFormatterContribution[] {
  const out: ResolvedFormatterContribution[] = [];
  const seen = new Set<string>();
  for (const ext of extensions) {
    if (!enabledIds.has(ext.id)) continue;
    const formatters = ext.contributes?.formatters;
    if (!Array.isArray(formatters)) continue;
    for (const fmt of formatters) {
      if (!fmt || typeof fmt !== "object") continue;
      if (!PLUGIN_ID_PATTERN.test(fmt.id) || seen.has(fmt.id)) continue;
      if (!isSafeCommandToken(fmt.command)) continue;
      const argCheck = validateSafeCommandArgs(fmt.args, fmt.id);
      if (!argCheck.ok) continue;
      const cleanExts = Array.isArray(fmt.extensions)
        ? fmt.extensions
            .filter((e): e is string => typeof e === "string" && FILE_EXT_RE.test(e.trim()))
            .map((e) => e.trim().toLowerCase())
        : [];
      if (cleanExts.length === 0) continue;
      const timeoutMs =
        typeof fmt.timeoutMs === "number" && Number.isFinite(fmt.timeoutMs)
          ? Math.max(500, Math.min(15000, Math.round(fmt.timeoutMs)))
          : 5000;
      seen.add(fmt.id);
      out.push({
        extensionId: ext.id,
        extensionName: ext.name,
        formatter: {
          id: fmt.id,
          name: fmt.name,
          extensions: cleanExts,
          command: fmt.command.trim(),
          args: argCheck.args,
          timeoutMs,
        },
      });
    }
  }
  return out;
}

export function resolveFormatterForFile(
  filePath: string | null | undefined,
  extensions: ExtensionEntry[],
  enabledIds: Set<string>
): ResolvedFormatterContribution | null {
  if (!filePath) return null;
  const trimmed = filePath.trim().toLowerCase();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx < 0) return null;
  const extName = trimmed.slice(dotIdx);
  const all = collectFormatterContributions(extensions, enabledIds);
  return all.find((entry) => entry.formatter.extensions.includes(extName)) ?? null;
}

export type PluginManifestValidationResult =
  | { valid: true; plugin: ExtensionEntry }
  | { valid: false; errors: string[] };

/**
 * Validates an arbitrary JSON UI Plugin manifest before installation.
 * Blocks unsafe IDs, unknown command actions, or malformed contribution arrays.
 */
export function validateCustomPluginManifest(
  raw: unknown
): PluginManifestValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, errors: ["Plugin manifest must be a JSON object."] };
  }

  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!PLUGIN_ID_PATTERN.test(id)) {
    errors.push("id must be 1–64 chars of lowercase letters, digits, hyphens, or underscores.");
  }
  if (getBuiltinPluginById(id)) {
    errors.push(`Plugin ID "${id}" is reserved by a built-in Buz plug-in.`);
  }

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) {
    errors.push("name is required and must be a non-empty string.");
  }

  const contributes =
    obj.contributes && typeof obj.contributes === "object" && !Array.isArray(obj.contributes)
      ? (obj.contributes as Record<string, unknown>)
      : null;

  if (!contributes) {
    errors.push("contributes object is required for UI plug-ins.");
  }

  const validCommands: ExtensionCommandContribution[] = [];
  if (contributes?.commands !== undefined) {
    if (!Array.isArray(contributes.commands)) {
      errors.push("contributes.commands must be an array.");
    } else {
      for (const c of contributes.commands) {
        if (!c || typeof c !== "object") {
          errors.push("Each command must be an object.");
          continue;
        }
        const cmd = c as Record<string, unknown>;
        const cmdId = typeof cmd.id === "string" ? cmd.id.trim() : "";
        const title = typeof cmd.title === "string" ? cmd.title.trim() : "";
        const action = cmd.action as ExtensionCommandAction;
        if (!cmdId || !title) {
          errors.push("Each command requires non-empty id and title.");
          continue;
        }
        if (!ALLOWED_COMMAND_ACTIONS.includes(action)) {
          errors.push(
            `Command "${cmdId}" uses unsupported action "${String(action)}". Allowed: ${ALLOWED_COMMAND_ACTIONS.join(", ")}.`
          );
          continue;
        }
        validCommands.push({
          id: cmdId,
          title,
          description: typeof cmd.description === "string" ? cmd.description : undefined,
          icon: typeof cmd.icon === "string" ? cmd.icon : undefined,
          action,
          payload: typeof cmd.payload === "string" ? cmd.payload : undefined,
        });
      }
    }
  }

  const validButtons: ExtensionToolbarContribution[] = [];
  if (contributes?.toolbarButtons !== undefined) {
    if (!Array.isArray(contributes.toolbarButtons)) {
      errors.push("contributes.toolbarButtons must be an array.");
    } else {
      for (const b of contributes.toolbarButtons) {
        if (!b || typeof b !== "object") {
          errors.push("Each toolbarButton must be an object.");
          continue;
        }
        const btn = b as Record<string, unknown>;
        const btnId = typeof btn.id === "string" ? btn.id.trim() : "";
        const command = typeof btn.command === "string" ? btn.command.trim() : "";
        const title = typeof btn.title === "string" ? btn.title.trim() : "";
        const icon = typeof btn.icon === "string" ? btn.icon.trim() : "zap";
        const location = btn.location === "editor-title" ? "editor-title" : "header-right";
        if (!btnId || !command || !title) {
          errors.push("Each toolbarButton requires id, command, and title.");
          continue;
        }
        if (!validCommands.some((c) => c.id === command)) {
          errors.push(`toolbarButton "${btnId}" references unknown command "${command}".`);
          continue;
        }
        validButtons.push({
          id: btnId,
          command,
          title,
          activeTitle: typeof btn.activeTitle === "string" ? btn.activeTitle : undefined,
          icon,
          location,
          order: typeof btn.order === "number" ? btn.order : 50,
          when: (btn.when as ExtensionWhenClause) ?? "always",
          requiresRootPath: Boolean(btn.requiresRootPath),
        });
      }
    }
  }

  const validStatusItems: ExtensionStatusBarContribution[] = [];
  if (contributes?.statusBarItems !== undefined) {
    if (!Array.isArray(contributes.statusBarItems)) {
      errors.push("contributes.statusBarItems must be an array.");
    } else {
      for (const s of contributes.statusBarItems) {
        if (!s || typeof s !== "object") {
          errors.push("Each statusBarItem must be an object.");
          continue;
        }
        const item = s as Record<string, unknown>;
        const itemId = typeof item.id === "string" ? item.id.trim() : "";
        const text = typeof item.text === "string" ? item.text.trim() : "";
        if (!itemId || !text) {
          errors.push("Each statusBarItem requires id and text.");
          continue;
        }
        validStatusItems.push({
          id: itemId,
          command: typeof item.command === "string" ? item.command.trim() : undefined,
          text,
          activeText: typeof item.activeText === "string" ? item.activeText : undefined,
          tooltip: typeof item.tooltip === "string" ? item.tooltip : undefined,
          icon: typeof item.icon === "string" ? item.icon : undefined,
          alignment: item.alignment === "left" ? "left" : "right",
          priority: typeof item.priority === "number" ? item.priority : 50,
          when: (item.when as ExtensionWhenClause) ?? "hasWorkspace",
        });
      }
    }
  }

  const validAgentModes: ExtensionAgentModeContribution[] = [];
  if (contributes?.agentModes !== undefined) {
    if (!Array.isArray(contributes.agentModes)) {
      errors.push("contributes.agentModes must be an array.");
    } else {
      for (let i = 0; i < contributes.agentModes.length; i++) {
        const res = validateAgentModeContribution(contributes.agentModes[i], i);
        if (!res.ok) {
          errors.push(res.error);
        } else {
          validAgentModes.push(res.value);
        }
      }
    }
  }

  const validThemes: BuzThemeManifest[] = [];
  if (contributes?.themes !== undefined) {
    if (!Array.isArray(contributes.themes)) {
      errors.push("contributes.themes must be an array.");
    } else {
      for (const rawTheme of contributes.themes) {
        const res = validateThemeManifest(rawTheme);
        if (!res.valid) {
          errors.push(`Invalid theme contribution: ${res.errors.join(" ")}`);
        } else if (getBuiltinThemeById(res.theme.id)) {
          errors.push(`Theme ID "${res.theme.id}" is reserved by a built-in Buz theme.`);
        } else {
          validThemes.push({ ...res.theme, builtin: false });
        }
      }
    }
  }

  const validMcpServers: ExtensionMcpServerContribution[] = [];
  if (contributes?.mcpServers !== undefined) {
    if (!Array.isArray(contributes.mcpServers)) {
      errors.push("contributes.mcpServers must be an array.");
    } else {
      for (const rawSrv of contributes.mcpServers) {
        if (!rawSrv || typeof rawSrv !== "object" || Array.isArray(rawSrv)) {
          errors.push("Each mcpServer contribution must be an object.");
          continue;
        }
        const srv = rawSrv as Record<string, unknown>;
        const srvId = typeof srv.id === "string" ? srv.id.trim() : "";
        const srvName = typeof srv.name === "string" ? srv.name.trim() : "";
        const srvDesc = typeof srv.description === "string" ? srv.description.trim() : "";
        const srvCmd = typeof srv.command === "string" ? srv.command.trim() : "";
        if (!PLUGIN_ID_PATTERN.test(srvId)) {
          errors.push(`mcpServer id "${srvId}" is invalid.`);
          continue;
        }
        if (!srvName || !srvDesc) {
          errors.push(`mcpServer "${srvId}" requires non-empty name and description.`);
          continue;
        }
        if (!isSafeCommandToken(srvCmd)) {
          errors.push(`mcpServer "${srvId}" uses unsafe command "${srvCmd}".`);
          continue;
        }
        const argCheck = validateSafeCommandArgs(srv.args ?? [], `mcpServer "${srvId}"`);
        if (!argCheck.ok) {
          errors.push(argCheck.error);
          continue;
        }
        validMcpServers.push({
          id: srvId,
          name: srvName,
          description: srvDesc,
          command: srvCmd,
          args: argCheck.args,
          envHint: typeof srv.envHint === "string" && srv.envHint.trim() ? srv.envHint.trim() : undefined,
        });
      }
    }
  }

  const validFormatters: ExtensionFormatterContribution[] = [];
  if (contributes?.formatters !== undefined) {
    if (!Array.isArray(contributes.formatters)) {
      errors.push("contributes.formatters must be an array.");
    } else {
      for (const rawFmt of contributes.formatters) {
        if (!rawFmt || typeof rawFmt !== "object" || Array.isArray(rawFmt)) {
          errors.push("Each formatter contribution must be an object.");
          continue;
        }
        const fmt = rawFmt as Record<string, unknown>;
        const fmtId = typeof fmt.id === "string" ? fmt.id.trim() : "";
        const fmtName = typeof fmt.name === "string" ? fmt.name.trim() : "";
        const fmtCmd = typeof fmt.command === "string" ? fmt.command.trim() : "";
        if (!PLUGIN_ID_PATTERN.test(fmtId)) {
          errors.push(`formatter id "${fmtId}" is invalid.`);
          continue;
        }
        if (!fmtName) {
          errors.push(`formatter "${fmtId}" requires a non-empty name.`);
          continue;
        }
        if (!isSafeCommandToken(fmtCmd)) {
          errors.push(`formatter "${fmtId}" uses unsafe command "${fmtCmd}".`);
          continue;
        }
        const argCheck = validateSafeCommandArgs(fmt.args ?? [], `formatter "${fmtId}"`);
        if (!argCheck.ok) {
          errors.push(argCheck.error);
          continue;
        }
        const rawExts = Array.isArray(fmt.extensions) ? fmt.extensions : [];
        const cleanExts = rawExts
          .filter((e): e is string => typeof e === "string" && FILE_EXT_RE.test(e.trim()))
          .map((e) => e.trim().toLowerCase());
        if (cleanExts.length === 0) {
          errors.push(`formatter "${fmtId}" must declare at least one valid file extension (e.g. ".py").`);
          continue;
        }
        const timeoutMs =
          typeof fmt.timeoutMs === "number" && Number.isFinite(fmt.timeoutMs)
            ? Math.max(500, Math.min(15000, Math.round(fmt.timeoutMs)))
            : 5000;
        validFormatters.push({
          id: fmtId,
          name: fmtName,
          extensions: cleanExts,
          command: fmtCmd,
          args: argCheck.args,
          timeoutMs,
        });
      }
    }
  }

  if (
    validButtons.length === 0 &&
    validStatusItems.length === 0 &&
    validAgentModes.length === 0 &&
    validThemes.length === 0 &&
    validMcpServers.length === 0 &&
    validFormatters.length === 0 &&
    !contributes?.configuration
  ) {
    errors.push(
      "Plugin must contribute at least one toolbarButton, statusBarItem, agentMode, theme, mcpServer, formatter, or configuration schema."
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    plugin: {
      id,
      name,
      subtitle: typeof obj.subtitle === "string" ? obj.subtitle : "Custom UI Plug-in",
      category: typeof obj.category === "string" ? obj.category : "tool",
      version: typeof obj.version === "string" ? obj.version : "1.0.0",
      released_at: new Date().toISOString().slice(0, 10),
      description:
        typeof obj.description === "string" && obj.description.trim()
          ? obj.description.trim()
          : "Custom user-installed Buz IDE UI plug-in.",
      publisher: typeof obj.publisher === "string" ? obj.publisher : "Custom Plug-in",
      homepage: typeof obj.homepage === "string" ? obj.homepage : "",
      license: typeof obj.license === "string" ? obj.license : "MIT",
      official_source: Boolean(obj.official_source),
      is_plugin: true,
      builtin_plugin: false,
      default_enabled: obj.default_enabled === false ? false : true,
      detect: { binaries: [], version_args: [] },
      platforms: {},
      contributes: {
        configuration: (contributes?.configuration as ExtensionEntry["contributes"] extends { configuration?: infer C } ? C : never) ?? undefined,
        commands: validCommands,
        toolbarButtons: validButtons,
        statusBarItems: validStatusItems,
        agentModes: validAgentModes.length > 0 ? validAgentModes : undefined,
        themes: validThemes.length > 0 ? validThemes : undefined,
        mcpServers: validMcpServers.length > 0 ? validMcpServers : undefined,
        formatters: validFormatters.length > 0 ? validFormatters : undefined,
      },
    },
  };
}
