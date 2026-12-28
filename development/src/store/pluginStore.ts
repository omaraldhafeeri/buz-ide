import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";
import type { ExtensionEntry } from "@/lib/extensions";
import {
  BUILTIN_PLUGIN_EXTENSIONS,
  collectMcpServerContributions,
  collectThemeContributions,
  getBuiltinPluginById,
  validateCustomPluginManifest,
} from "@/lib/contributions";
import { useThemeStore } from "@/store/themeStore";
import { useMcpStore } from "@/store/mcpStore";

interface PluginPersistencePayload {
  disabledIds: string[];
  enabledOptionalIds: string[];
  customPlugins: Record<string, unknown>;
}

const BROWSER_STORAGE_KEY = "buz_ide_plugins_v1";
let memoryFallback: PluginPersistencePayload | null = null;

export function clearBrowserPluginCache(): void {
  memoryFallback = null;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.removeItem(BROWSER_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

function loadBrowserPluginState(): PluginPersistencePayload {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      const raw = globalThis.localStorage.getItem(BROWSER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PluginPersistencePayload>;
        return {
          disabledIds: Array.isArray(parsed.disabledIds) ? parsed.disabledIds : [],
          enabledOptionalIds: Array.isArray(parsed.enabledOptionalIds)
            ? parsed.enabledOptionalIds
            : [],
          customPlugins:
            parsed.customPlugins && typeof parsed.customPlugins === "object"
              ? parsed.customPlugins
              : {},
        };
      }
    }
  } catch {
    // Fall back to memory
  }
  if (memoryFallback) return memoryFallback;
  return { disabledIds: [], enabledOptionalIds: [], customPlugins: {} };
}

function saveBrowserPluginState(state: PluginPersistencePayload): void {
  memoryFallback = state;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function ipcLoadPluginState(): Promise<PluginPersistencePayload> {
  if (!isTauriRuntime()) {
    return loadBrowserPluginState();
  }
  return invoke<PluginPersistencePayload>("plugins_load_state");
}

async function ipcSetPluginEnabled(
  pluginId: string,
  enabled: boolean,
  isOptional: boolean
): Promise<PluginPersistencePayload> {
  if (!isTauriRuntime()) {
    const cur = loadBrowserPluginState();
    const disabled = new Set(cur.disabledIds);
    const enabledOpt = new Set(cur.enabledOptionalIds);
    if (isOptional) {
      if (enabled) {
        enabledOpt.add(pluginId);
        disabled.delete(pluginId);
      } else {
        enabledOpt.delete(pluginId);
      }
    } else if (enabled) {
      disabled.delete(pluginId);
    } else {
      disabled.add(pluginId);
    }
    const next: PluginPersistencePayload = {
      disabledIds: Array.from(disabled),
      enabledOptionalIds: Array.from(enabledOpt),
      customPlugins: cur.customPlugins,
    };
    saveBrowserPluginState(next);
    return next;
  }
  return invoke<PluginPersistencePayload>("plugins_set_enabled", {
    pluginId,
    enabled,
    isOptional,
  });
}

async function ipcSaveCustomPlugin(
  pluginId: string,
  manifest: ExtensionEntry
): Promise<PluginPersistencePayload> {
  if (!isTauriRuntime()) {
    const cur = loadBrowserPluginState();
    const next: PluginPersistencePayload = {
      disabledIds: cur.disabledIds.filter((id) => id !== pluginId),
      enabledOptionalIds: cur.enabledOptionalIds,
      customPlugins: {
        ...cur.customPlugins,
        [pluginId]: manifest,
      },
    };
    saveBrowserPluginState(next);
    return next;
  }
  return invoke<PluginPersistencePayload>("plugins_save_custom", {
    pluginId,
    manifest,
  });
}

async function ipcDeleteCustomPlugin(pluginId: string): Promise<PluginPersistencePayload> {
  if (!isTauriRuntime()) {
    const cur = loadBrowserPluginState();
    const nextCustom = { ...cur.customPlugins };
    delete nextCustom[pluginId];
    const next: PluginPersistencePayload = {
      disabledIds: cur.disabledIds.filter((id) => id !== pluginId),
      enabledOptionalIds: cur.enabledOptionalIds.filter((id) => id !== pluginId),
      customPlugins: nextCustom,
    };
    saveBrowserPluginState(next);
    return next;
  }
  return invoke<PluginPersistencePayload>("plugins_delete_custom", { pluginId });
}

export interface QuarantinedPlugin {
  id: string;
  errors: string[];
  quarantinedAt: string;
}

function parseValidatedCustomPlugins(
  rawMap: Record<string, unknown>
): { valid: Record<string, ExtensionEntry>; quarantined: QuarantinedPlugin[] } {
  const valid: Record<string, ExtensionEntry> = {};
  const quarantined: QuarantinedPlugin[] = [];
  for (const [key, raw] of Object.entries(rawMap || {})) {
    const res = validateCustomPluginManifest(raw);
    if (res.valid) {
      valid[res.plugin.id || key] = res.plugin;
    } else {
      quarantined.push({
        id: key,
        errors: res.errors,
        quarantinedAt: new Date().toISOString(),
      });
    }
  }
  return { valid, quarantined };
}

function syncDerivedContributions(
  allPlugins: ExtensionEntry[],
  enabledIds: Set<string>
): void {
  const themes = collectThemeContributions(allPlugins, enabledIds).map((t) => t.theme);
  useThemeStore.getState().syncPluginThemes(themes);

  const mcpPresets = collectMcpServerContributions(allPlugins, enabledIds).map((entry) => ({
    ...entry.server,
    extensionId: entry.extensionId,
    extensionName: entry.extensionName,
  }));
  useMcpStore.getState().syncPluginMcpServers(mcpPresets);
}

export interface PluginNotice {
  pluginName: string;
  text: string;
  ts: number;
}

export interface PluginStoreState {
  disabledIds: string[];
  enabledOptionalIds: string[];
  customPlugins: Record<string, ExtensionEntry>;
  quarantinedPlugins: QuarantinedPlugin[];
  loaded: boolean;
  lastError: string | null;
  lastNotice: PluginNotice | null;

  initPlugins: () => Promise<void>;
  getAllPlugins: () => ExtensionEntry[];
  isPluginEnabled: (id: string) => boolean;
  getEnabledPluginIds: () => Set<string>;
  setPluginEnabled: (id: string, enabled: boolean) => Promise<void>;
  installCustomPlugin: (
    rawManifest: unknown
  ) => Promise<{ ok: boolean; errors?: string[]; plugin?: ExtensionEntry }>;
  deleteCustomPlugin: (id: string) => Promise<void>;
  dismissQuarantinedPlugin: (id: string) => Promise<void>;
  showNotice: (pluginName: string, text: string) => void;
  clearNotice: () => void;
  clearError: () => void;
}

export const usePluginStore = create<PluginStoreState>((set, get) => ({
  disabledIds: [],
  enabledOptionalIds: [],
  customPlugins: {},
  quarantinedPlugins: [],
  loaded: false,
  lastError: null,
  lastNotice: null,

  initPlugins: async () => {
    try {
      const payload = await ipcLoadPluginState();
      const { valid, quarantined } = parseValidatedCustomPlugins(payload.customPlugins);
      set({
        disabledIds: payload.disabledIds ?? [],
        enabledOptionalIds: payload.enabledOptionalIds ?? [],
        customPlugins: valid,
        quarantinedPlugins: quarantined,
        loaded: true,
        lastError: null,
      });
      syncDerivedContributions(get().getAllPlugins(), get().getEnabledPluginIds());
    } catch (err) {
      set({
        loaded: true,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  getAllPlugins: () => {
    const customList = Object.values(get().customPlugins).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    return [...BUILTIN_PLUGIN_EXTENSIONS, ...customList];
  },

  isPluginEnabled: (id: string) => {
    const { disabledIds, enabledOptionalIds, customPlugins } = get();
    const builtin = getBuiltinPluginById(id);
    if (builtin) {
      if (builtin.default_enabled === false) {
        return enabledOptionalIds.includes(id) && !disabledIds.includes(id);
      }
      return !disabledIds.includes(id);
    }
    if (customPlugins[id]) {
      return !disabledIds.includes(id);
    }
    return false;
  },

  getEnabledPluginIds: () => {
    const all = get().getAllPlugins();
    const enabled = new Set<string>();
    for (const ext of all) {
      if (get().isPluginEnabled(ext.id)) {
        enabled.add(ext.id);
      }
    }
    return enabled;
  },

  setPluginEnabled: async (id: string, enabled: boolean) => {
    const builtin = getBuiltinPluginById(id);
    const isOptional = Boolean(builtin && builtin.default_enabled === false);
    const prevDisabled = get().disabledIds;
    const prevOpt = get().enabledOptionalIds;

    const nextDisabled = new Set(prevDisabled);
    const nextOpt = new Set(prevOpt);
    if (isOptional) {
      if (enabled) {
        nextOpt.add(id);
        nextDisabled.delete(id);
      } else {
        nextOpt.delete(id);
      }
    } else if (enabled) {
      nextDisabled.delete(id);
    } else {
      nextDisabled.add(id);
    }

    set({
      disabledIds: Array.from(nextDisabled),
      enabledOptionalIds: Array.from(nextOpt),
      lastError: null,
    });
    syncDerivedContributions(get().getAllPlugins(), get().getEnabledPluginIds());

    try {
      await ipcSetPluginEnabled(id, enabled, isOptional);
    } catch (err) {
      set({
        disabledIds: prevDisabled,
        enabledOptionalIds: prevOpt,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  installCustomPlugin: async (rawManifest: unknown) => {
    const res = validateCustomPluginManifest(rawManifest);
    if (!res.valid) {
      set({ lastError: res.errors.join(" ") });
      return { ok: false, errors: res.errors };
    }

    const plugin = res.plugin;
    const prevCustom = get().customPlugins;
    const prevDisabled = get().disabledIds;

    set({
      customPlugins: { ...prevCustom, [plugin.id]: plugin },
      disabledIds: prevDisabled.filter((id) => id !== plugin.id),
      quarantinedPlugins: get().quarantinedPlugins.filter((q) => q.id !== plugin.id),
      lastError: null,
    });
    syncDerivedContributions(get().getAllPlugins(), get().getEnabledPluginIds());

    try {
      await ipcSaveCustomPlugin(plugin.id, plugin);
      return { ok: true, plugin };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        customPlugins: prevCustom,
        disabledIds: prevDisabled,
        lastError: msg,
      });
      return { ok: false, errors: [msg] };
    }
  },

  deleteCustomPlugin: async (id: string) => {
    const prevCustom = get().customPlugins;
    if (!prevCustom[id]) return;
    const nextCustom = { ...prevCustom };
    delete nextCustom[id];
    set({
      customPlugins: nextCustom,
      disabledIds: get().disabledIds.filter((d) => d !== id),
      enabledOptionalIds: get().enabledOptionalIds.filter((d) => d !== id),
      lastError: null,
    });
    syncDerivedContributions(get().getAllPlugins(), get().getEnabledPluginIds());
    try {
      await ipcDeleteCustomPlugin(id);
    } catch (err) {
      set({
        customPlugins: prevCustom,
        lastError: err instanceof Error ? err.message : String(err),
      });
      syncDerivedContributions(get().getAllPlugins(), get().getEnabledPluginIds());
    }
  },

  dismissQuarantinedPlugin: async (id: string) => {
    set({
      quarantinedPlugins: get().quarantinedPlugins.filter((q) => q.id !== id),
    });
    try {
      await ipcDeleteCustomPlugin(id);
    } catch {
      // Best-effort cleanup of corrupted persistence record
    }
  },

  showNotice: (pluginName: string, text: string) =>
    set({ lastNotice: { pluginName, text, ts: Date.now() } }),

  clearNotice: () => set({ lastNotice: null }),
  clearError: () => set({ lastError: null }),
}));
