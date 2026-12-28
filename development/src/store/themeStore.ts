import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";
import {
  applyThemeToDomAtomic,
  BUILTIN_THEMES,
  BUZ_DARK_ZINC_THEME,
  BuzThemeManifest,
  DEFAULT_THEME_ID,
  getBuiltinThemeById,
  validateThemeManifest,
} from "@/lib/themeContract";

interface ThemePersistencePayload {
  activeThemeId: string;
  customThemes: Record<string, unknown>;
}

const BROWSER_STORAGE_KEY = "buz_ide_themes_v1";
let memoryFallbackState: ThemePersistencePayload | null = null;

export function clearBrowserThemeCache(): void {
  memoryFallbackState = null;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.removeItem(BROWSER_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage contexts
  }
}

function loadBrowserThemeState(): ThemePersistencePayload {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      const raw = globalThis.localStorage.getItem(BROWSER_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ThemePersistencePayload>;
        return {
          activeThemeId:
            typeof parsed.activeThemeId === "string"
              ? parsed.activeThemeId
              : DEFAULT_THEME_ID,
          customThemes:
            parsed.customThemes && typeof parsed.customThemes === "object"
              ? parsed.customThemes
              : {},
        };
      }
    }
  } catch {
    // Fall back to memory
  }
  if (memoryFallbackState) return memoryFallbackState;
  return { activeThemeId: DEFAULT_THEME_ID, customThemes: {} };
}

function saveBrowserThemeState(state: ThemePersistencePayload): void {
  memoryFallbackState = state;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function ipcLoadThemeState(): Promise<ThemePersistencePayload> {
  if (!isTauriRuntime()) {
    return loadBrowserThemeState();
  }
  return invoke<ThemePersistencePayload>("themes_load_state");
}

async function ipcSetActiveTheme(themeId: string): Promise<ThemePersistencePayload> {
  if (!isTauriRuntime()) {
    const current = loadBrowserThemeState();
    const next = { ...current, activeThemeId: themeId };
    saveBrowserThemeState(next);
    return next;
  }
  return invoke<ThemePersistencePayload>("themes_set_active", { themeId });
}

async function ipcSaveCustomTheme(
  themeId: string,
  manifest: BuzThemeManifest,
  activate: boolean
): Promise<ThemePersistencePayload> {
  if (!isTauriRuntime()) {
    const current = loadBrowserThemeState();
    const next: ThemePersistencePayload = {
      activeThemeId: activate ? themeId : current.activeThemeId,
      customThemes: {
        ...current.customThemes,
        [themeId]: manifest,
      },
    };
    saveBrowserThemeState(next);
    return next;
  }
  return invoke<ThemePersistencePayload>("themes_save_custom", {
    themeId,
    manifest,
    activate,
  });
}

async function ipcDeleteCustomTheme(themeId: string): Promise<ThemePersistencePayload> {
  if (!isTauriRuntime()) {
    const current = loadBrowserThemeState();
    const nextCustom = { ...current.customThemes };
    delete nextCustom[themeId];
    const next: ThemePersistencePayload = {
      activeThemeId:
        current.activeThemeId === themeId ? DEFAULT_THEME_ID : current.activeThemeId,
      customThemes: nextCustom,
    };
    saveBrowserThemeState(next);
    return next;
  }
  return invoke<ThemePersistencePayload>("themes_delete_custom", { themeId });
}

function parseValidatedCustomThemes(
  rawMap: Record<string, unknown>
): Record<string, BuzThemeManifest> {
  const out: Record<string, BuzThemeManifest> = {};
  for (const [key, raw] of Object.entries(rawMap || {})) {
    const res = validateThemeManifest(raw);
    if (res.valid) {
      out[res.theme.id || key] = { ...res.theme, builtin: false };
    }
  }
  return out;
}

export interface ThemeStoreState {
  activeThemeId: string;
  activeTheme: BuzThemeManifest;
  customThemes: Record<string, BuzThemeManifest>;
  pluginThemes: Record<string, BuzThemeManifest>;
  loaded: boolean;
  lastError: string | null;
  initThemes: () => Promise<void>;
  getAllThemes: () => BuzThemeManifest[];
  syncPluginThemes: (themes: BuzThemeManifest[]) => void;
  setActiveTheme: (themeId: string) => Promise<boolean>;
  installCustomTheme: (
    rawManifest: unknown,
    activate?: boolean
  ) => Promise<{ ok: boolean; errors?: string[]; theme?: BuzThemeManifest }>;
  deleteCustomTheme: (themeId: string) => Promise<void>;
  resetToDefaultTheme: () => Promise<void>;
  clearError: () => void;
}

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  activeThemeId: DEFAULT_THEME_ID,
  activeTheme: BUZ_DARK_ZINC_THEME,
  customThemes: {},
  pluginThemes: {},
  loaded: false,
  lastError: null,

  initThemes: async () => {
    try {
      const payload = await ipcLoadThemeState();
      const customThemes = parseValidatedCustomThemes(payload.customThemes);
      const resolved =
        getBuiltinThemeById(payload.activeThemeId) ??
        customThemes[payload.activeThemeId] ??
        get().pluginThemes[payload.activeThemeId] ??
        BUZ_DARK_ZINC_THEME;

      const applied = applyThemeToDomAtomic(resolved);
      if (!applied.ok) {
        applyThemeToDomAtomic(BUZ_DARK_ZINC_THEME);
        set({
          activeThemeId: DEFAULT_THEME_ID,
          activeTheme: BUZ_DARK_ZINC_THEME,
          customThemes,
          loaded: true,
          lastError: applied.error ?? "Theme apply failed; reverted to default Dark Zinc.",
        });
        return;
      }

      set({
        activeThemeId: resolved.id,
        activeTheme: resolved,
        customThemes,
        loaded: true,
        lastError: null,
      });
    } catch (err) {
      applyThemeToDomAtomic(BUZ_DARK_ZINC_THEME);
      set({
        activeThemeId: DEFAULT_THEME_ID,
        activeTheme: BUZ_DARK_ZINC_THEME,
        loaded: true,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  },

  getAllThemes: () => {
    const merged = new Map<string, BuzThemeManifest>();
    for (const t of Object.values(get().pluginThemes)) {
      if (!getBuiltinThemeById(t.id)) merged.set(t.id, t);
    }
    for (const t of Object.values(get().customThemes)) {
      if (!getBuiltinThemeById(t.id)) merged.set(t.id, t);
    }
    const extraList = Array.from(merged.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    return [...BUILTIN_THEMES, ...extraList];
  },

  syncPluginThemes: (themes: BuzThemeManifest[]) => {
    const nextPluginThemes: Record<string, BuzThemeManifest> = {};
    for (const raw of themes) {
      const check = validateThemeManifest(raw);
      if (check.valid && !getBuiltinThemeById(check.theme.id)) {
        nextPluginThemes[check.theme.id] = { ...check.theme, builtin: false };
      }
    }
    const { activeThemeId, customThemes } = get();
    const stillExists =
      Boolean(getBuiltinThemeById(activeThemeId)) ||
      Boolean(customThemes[activeThemeId]) ||
      Boolean(nextPluginThemes[activeThemeId]);

    if (!stillExists) {
      applyThemeToDomAtomic(BUZ_DARK_ZINC_THEME);
      set({
        pluginThemes: nextPluginThemes,
        activeThemeId: DEFAULT_THEME_ID,
        activeTheme: BUZ_DARK_ZINC_THEME,
      });
      return;
    }

    set({ pluginThemes: nextPluginThemes });
  },

  setActiveTheme: async (themeId: string) => {
    const { customThemes, pluginThemes, activeTheme } = get();
    const target =
      getBuiltinThemeById(themeId) ??
      customThemes[themeId] ??
      pluginThemes[themeId];
    if (!target) {
      set({ lastError: `Theme "${themeId}" was not found.` });
      return false;
    }

    const applied = applyThemeToDomAtomic(target);
    if (!applied.ok) {
      applyThemeToDomAtomic(activeTheme);
      set({ lastError: applied.error ?? "Failed to apply theme." });
      return false;
    }

    set({
      activeThemeId: target.id,
      activeTheme: target,
      lastError: null,
    });

    try {
      await ipcSetActiveTheme(target.id);
      return true;
    } catch (err) {
      // Roll back DOM and store on persistence failure
      applyThemeToDomAtomic(activeTheme);
      set({
        activeThemeId: activeTheme.id,
        activeTheme,
        lastError: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  },

  installCustomTheme: async (rawManifest: unknown, activate = true) => {
    const validation = validateThemeManifest(rawManifest);
    if (!validation.valid) {
      set({ lastError: validation.errors.join(" ") });
      return { ok: false, errors: validation.errors };
    }

    if (getBuiltinThemeById(validation.theme.id)) {
      const msg = `Cannot overwrite built-in theme ID "${validation.theme.id}". Choose a unique custom ID.`;
      set({ lastError: msg });
      return { ok: false, errors: [msg] };
    }

    const theme: BuzThemeManifest = { ...validation.theme, builtin: false };
    const prev = get().activeTheme;

    if (activate) {
      const applied = applyThemeToDomAtomic(theme);
      if (!applied.ok) {
        applyThemeToDomAtomic(prev);
        const msg = applied.error ?? "Failed to apply custom theme.";
        set({ lastError: msg });
        return { ok: false, errors: [msg] };
      }
    }

    try {
      await ipcSaveCustomTheme(theme.id, theme, activate);
      set((state) => ({
        customThemes: {
          ...state.customThemes,
          [theme.id]: theme,
        },
        activeThemeId: activate ? theme.id : state.activeThemeId,
        activeTheme: activate ? theme : state.activeTheme,
        lastError: null,
      }));
      return { ok: true, theme };
    } catch (err) {
      if (activate) {
        applyThemeToDomAtomic(prev);
      }
      const msg = err instanceof Error ? err.message : String(err);
      set({ lastError: msg });
      return { ok: false, errors: [msg] };
    }
  },

  deleteCustomTheme: async (themeId: string) => {
    const { activeThemeId, customThemes } = get();
    if (!customThemes[themeId]) return;

    const nextCustom = { ...customThemes };
    delete nextCustom[themeId];
    const fallingBack = activeThemeId === themeId;

    if (fallingBack) {
      applyThemeToDomAtomic(BUZ_DARK_ZINC_THEME);
    }

    set({
      customThemes: nextCustom,
      activeThemeId: fallingBack ? DEFAULT_THEME_ID : activeThemeId,
      activeTheme: fallingBack ? BUZ_DARK_ZINC_THEME : get().activeTheme,
      lastError: null,
    });

    try {
      await ipcDeleteCustomTheme(themeId);
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  resetToDefaultTheme: async () => {
    await get().setActiveTheme(DEFAULT_THEME_ID);
  },

  clearError: () => set({ lastError: null }),
}));
