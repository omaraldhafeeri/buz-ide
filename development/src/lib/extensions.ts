import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/config";
import type { BuzThemeManifest } from "@/lib/themeContract";

export interface DetectSpec {
  binaries: string[];
  version_args: string[];
}

export interface PlatformArtifact {
  url: string;
  sha256?: string;
  checksum_url?: string;
  checksum_filename?: string;
  archive_type: string;
  bin_subpath: string;
  strip_components?: number;
  notes?: string;
}

export type ExtensionSettingType = "boolean" | "string" | "number" | "enum" | "array";
export type ExtensionSettingValue = boolean | string | number | string[];

export interface ExtensionSettingProperty {
  type: ExtensionSettingType;
  title: string;
  description?: string;
  default: ExtensionSettingValue;
  enum?: string[];
  enumDescriptions?: string[];
  minimum?: number;
  maximum?: number;
  step?: number;
  placeholder?: string;
  pattern?: string;
  secret?: boolean;
  group?: string;
  order?: number;
}

export interface ExtensionConfigurationSchema {
  title?: string;
  properties: Record<string, ExtensionSettingProperty>;
}

export type ExtensionWhenClause = "always" | "hasWorkspace" | "hasRootPath" | "hasActiveFile" | "isWebFile";

export type ExtensionCommandAction =
  | "buz.livePreview.toggle"
  | "buz.terminal.toggle"
  | "buz.settings.open"
  | "buz.settings.appearance"
  | "buz.editor.splitHorizontal"
  | "buz.git.open"
  | "buz.theme.cycle"
  | "buz.agentMode.select"
  | "buz.notify";

export interface ExtensionCommandContribution {
  id: string;
  title: string;
  description?: string;
  icon?: string;
  action: ExtensionCommandAction;
  payload?: string;
}

export interface ExtensionToolbarContribution {
  id: string;
  command: string;
  title: string;
  activeTitle?: string;
  icon: string;
  location: "header-right" | "editor-title";
  order?: number;
  when?: ExtensionWhenClause;
  requiresRootPath?: boolean;
  activeWhen?: "livePreviewOpen" | "terminalOpen" | "splitActive";
}

export interface ExtensionStatusBarContribution {
  id: string;
  command?: string;
  text: string;
  activeText?: string;
  tooltip?: string;
  icon?: string;
  alignment: "left" | "right";
  priority?: number;
  when?: ExtensionWhenClause;
  activeWhen?: "livePreviewOpen" | "terminalOpen" | "splitActive";
}

export interface ExtensionSubAgentRole {
  id: string;
  name: string;
  role: string;
  systemPrompt: string;
  icon?: string;
  permissionScope?: "read_only" | "read_write" | "full_access";
}

export interface ExtensionAgentQuickAction {
  label: string;
  prompt: string;
}

export interface ExtensionAgentModeContribution {
  id: string;
  name: string;
  shortName?: string;
  description: string;
  icon?: string;
  baseEngine: "mentor" | "coder";
  defaultPermission?: "read_only" | "read_write" | "full_access";
  systemPrompt: string;
  quickActions?: ExtensionAgentQuickAction[];
  supportsSubAgents?: boolean;
  subAgents?: ExtensionSubAgentRole[];
  maxSubAgents?: number;
}

export interface ExtensionMcpServerContribution {
  id: string;
  name: string;
  description: string;
  command: string;
  args: string[];
  envHint?: string;
}

export interface ExtensionFormatterContribution {
  id: string;
  name: string;
  extensions: string[];
  command: string;
  args: string[];
  timeoutMs?: number;
}

export interface ExtensionContributes {
  configuration?: ExtensionConfigurationSchema;
  commands?: ExtensionCommandContribution[];
  toolbarButtons?: ExtensionToolbarContribution[];
  statusBarItems?: ExtensionStatusBarContribution[];
  agentModes?: ExtensionAgentModeContribution[];
  themes?: BuzThemeManifest[];
  mcpServers?: ExtensionMcpServerContribution[];
  formatters?: ExtensionFormatterContribution[];
}

export interface ExtensionEntry {
  id: string;
  name: string;
  subtitle?: string | null;
  category: string;
  version: string;
  released_at?: string | null;
  description: string;
  publisher: string;
  homepage: string;
  license: string;
  official_source: boolean;
  is_plugin?: boolean;
  builtin_plugin?: boolean;
  default_enabled?: boolean;
  requires?: string[];
  detect: DetectSpec;
  run_commands?: Record<string, string>;
  env?: Record<string, string>;
  platforms: Record<string, PlatformArtifact>;
  contributes?: ExtensionContributes;
}

export interface RegistryIndex {
  schema_version: number;
  registry_name: string;
  generated_at?: string | null;
  count: number;
  extensions: ExtensionEntry[];
}

export interface ExtensionStatus {
  id: string;
  buz_installed: boolean;
  system_detected: boolean;
  installed_version: string | null;
  system_version: string | null;
  bin_dir: string | null;
}

export interface InstalledRecord {
  id: string;
  version: string;
  bin_dir: string;
  sha256: string;
}

export type InstallProgressStage =
  | "preparing"
  | "resuming"
  | "downloading"
  | "verifying"
  | "extracting"
  | "configuring"
  | "done"
  | "cancelled"
  | "error";

export interface InstallProgressEvent {
  id: string;
  stage: InstallProgressStage;
  downloaded_bytes: number;
  total_bytes: number | null;
  percent: number | null;
  speed_bps: number | null;
  message: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  language: "Language",
  theme: "Theme",
  mentor: "Mentor",
  tool: "Tool",
};

export function formatCategoryLabel(category: string): string {
  const key = category.trim().toLowerCase();
  if (CATEGORY_LABELS[key]) return CATEGORY_LABELS[key];
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : "Extension";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(value)} ${units[idx]}` : `${value.toFixed(1)} ${units[idx]}`;
}

export function formatProgressLabel(evt: InstallProgressEvent): string {
  switch (evt.stage) {
    case "preparing":
      return "Preparing...";
    case "resuming": {
      const pct = evt.percent !== null ? `${evt.percent}%` : formatBytes(evt.downloaded_bytes);
      return `Resuming ${pct}...`;
    }
    case "downloading": {
      const pct = evt.percent !== null ? `${evt.percent}%` : formatBytes(evt.downloaded_bytes);
      const speed = evt.speed_bps && evt.speed_bps > 0 ? ` · ${formatBytes(evt.speed_bps)}/s` : "";
      return `Downloading ${pct}${speed}`;
    }
    case "verifying":
      return "Verifying SHA-256...";
    case "extracting":
      return evt.percent !== null ? `Extracting ${evt.percent}%` : "Extracting...";
    case "configuring":
      return "Finalizing...";
    case "done":
      return "Ready";
    case "cancelled":
      return "Cancelled";
    default:
      return evt.message || "Installing...";
  }
}

const EXTENSION_ALIASES: Record<string, string> = {
  ".h": ".c",
  ".hpp": ".cpp",
  ".cc": ".cpp",
  ".cxx": ".cpp",
  ".pyw": ".py",
};

export function findMissingExtensionForFile(
  filePath: string,
  extensions: ExtensionEntry[],
  statuses: Record<string, ExtensionStatus>
): ExtensionEntry | null {
  const dotIdx = filePath.lastIndexOf(".");
  if (dotIdx < 0 || dotIdx === filePath.length - 1) return null;
  const rawExt = filePath.slice(dotIdx).toLowerCase();
  const normalizedExt = EXTENSION_ALIASES[rawExt] ?? rawExt;

  for (const ext of extensions) {
    const cmds = ext.run_commands ?? {};
    if (rawExt in cmds || normalizedExt in cmds) {
      const st = statuses[ext.id];
      if (st?.buz_installed || st?.system_detected) {
        return null;
      }
      return ext;
    }
  }
  return null;
}

export function filterExtensions(
  extensions: ExtensionEntry[],
  query: string
): ExtensionEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return extensions;
  return extensions.filter(
    (ext) =>
      ext.id.toLowerCase().includes(q) ||
      ext.name.toLowerCase().includes(q) ||
      (ext.subtitle?.toLowerCase().includes(q) ?? false) ||
      ext.description.toLowerCase().includes(q) ||
      ext.publisher.toLowerCase().includes(q) ||
      ext.category.toLowerCase().includes(q) ||
      formatCategoryLabel(ext.category).toLowerCase().includes(q)
  );
}

export async function fetchExtensionsRegistry(
  registryUrlOverride?: string
): Promise<RegistryIndex> {
  if (!isTauriRuntime()) {
    return {
      schema_version: 1,
      registry_name: "Buz IDE Extensions",
      generated_at: null,
      count: 0,
      extensions: [],
    };
  }
  return invoke<RegistryIndex>("extensions_fetch_registry", {
    registryUrlOverride: registryUrlOverride ?? null,
  });
}

export async function getExtensionStatuses(
  extensions: ExtensionEntry[]
): Promise<ExtensionStatus[]> {
  if (!isTauriRuntime()) {
    return extensions.map((ext) => ({
      id: ext.id,
      buz_installed: false,
      system_detected: false,
      installed_version: null,
      system_version: null,
      bin_dir: null,
    }));
  }
  return invoke<ExtensionStatus[]>("extensions_get_statuses", { extensions });
}

export async function installExtension(
  extension: ExtensionEntry
): Promise<InstalledRecord> {
  if (!isTauriRuntime()) {
    throw new Error("Installing extensions requires the Buz IDE desktop app.");
  }
  return invoke<InstalledRecord>("extensions_install", { extension });
}

export async function cancelExtensionInstall(id: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("extensions_cancel_install", { id });
}

export async function subscribeExtensionProgress(
  handler: (evt: InstallProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<InstallProgressEvent>("extensions://progress", (event) => {
    handler(event.payload);
  });
}

export async function uninstallExtension(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("Uninstalling extensions requires the Buz IDE desktop app.");
  }
  await invoke("extensions_uninstall", { id });
}
