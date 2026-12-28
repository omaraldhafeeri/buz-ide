import { create } from "zustand";
import { AppConfig, loadAppConfig, saveAppConfig } from "@/lib/config";
import { applyUiZoom, clampUiZoom, UI_ZOOM_DEFAULT, UI_ZOOM_STEP } from "@/lib/fonts";

export const MIN_EDITOR_FONT_SIZE = 10;
export const MAX_EDITOR_FONT_SIZE = 32;
export const DEFAULT_EDITOR_FONT_SIZE = 14;

export function clampEditorFontSize(size: number): number {
  return Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_FONT_SIZE, Math.round(size)));
}

export function getEffectiveEditorFontSize(
  baseFontSize: number | undefined,
  zoomOffset: number
): number {
  const base = baseFontSize ?? DEFAULT_EDITOR_FONT_SIZE;
  return clampEditorFontSize(base + zoomOffset);
}

export type SettingsSectionId =
  | "ai"
  | "mcp"
  | "appearance"
  | "editor"
  | "terminal"
  | "extensions"
  | "workspace";

interface ConfigState {
  config: AppConfig | null;
  configPath: string | null;
  loading: boolean;
  saving: boolean;
  error: string | null;
  settingsOpen: boolean;
  settingsSection: SettingsSectionId;
  editorZoomOffset: number;
  initConfig: () => Promise<void>;
  saveConfig: (nextConfig: AppConfig) => Promise<void>;
  openSettings: (section?: SettingsSectionId) => void;
  closeSettings: () => void;
  toggleSettings: () => void;
  zoomEditorIn: () => void;
  zoomEditorOut: () => void;
  resetEditorZoom: () => void;
  setUiZoom: (nextZoom: number) => Promise<void>;
  zoomUiIn: () => Promise<void>;
  zoomUiOut: () => Promise<void>;
  resetUiZoom: () => Promise<void>;
}

export const useConfigStore = create<ConfigState>((set, get) => ({
  config: null,
  configPath: null,
  loading: false,
  saving: false,
  error: null,
  settingsOpen: false,
  settingsSection: "ai",
  editorZoomOffset: 0,
  initConfig: async () => {
    set({ loading: true, error: null });
    try {
      const res = await loadAppConfig();
      set({ config: res.config, configPath: res.path, loading: false });
    } catch (err) {
      set({
        error: err instanceof Error ? err.message : String(err),
        loading: false,
      });
    }
  },
  saveConfig: async (nextConfig: AppConfig) => {
    set({ saving: true, error: null });
    try {
      const res = await saveAppConfig(nextConfig);
      set({
        config: res.config,
        configPath: res.path,
        saving: false,
        editorZoomOffset: 0,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ error: message, saving: false });
      throw new Error(message);
    }
  },
  openSettings: (section) =>
    set((state) => ({
      settingsOpen: true,
      settingsSection: section ?? state.settingsSection,
    })),
  closeSettings: () => set({ settingsOpen: false }),
  toggleSettings: () =>
    set((state) => ({ settingsOpen: !state.settingsOpen })),
  zoomEditorIn: () =>
    set((state) => {
      const base = state.config?.editor.font_size ?? DEFAULT_EDITOR_FONT_SIZE;
      const current = clampEditorFontSize(base + state.editorZoomOffset);
      const next = clampEditorFontSize(current + 1);
      return { editorZoomOffset: next - base };
    }),
  zoomEditorOut: () =>
    set((state) => {
      const base = state.config?.editor.font_size ?? DEFAULT_EDITOR_FONT_SIZE;
      const current = clampEditorFontSize(base + state.editorZoomOffset);
      const next = clampEditorFontSize(current - 1);
      return { editorZoomOffset: next - base };
    }),
  resetEditorZoom: () => set({ editorZoomOffset: 0 }),
  setUiZoom: async (nextZoom: number) => {
    const clamped = await applyUiZoom(nextZoom);
    const current = get().config;
    if (!current) return;
    if (clampUiZoom(current.editor.ui_zoom) === clamped) return;
    const updated: AppConfig = {
      ...current,
      editor: { ...current.editor, ui_zoom: clamped },
    };
    set({ config: updated });
    try {
      const res = await saveAppConfig(updated);
      set({ config: res.config, configPath: res.path });
    } catch {
      // Keep live zoom applied even if disk save fails
    }
  },
  zoomUiIn: async () => {
    const cur = clampUiZoom(get().config?.editor.ui_zoom);
    await get().setUiZoom(cur + UI_ZOOM_STEP);
  },
  zoomUiOut: async () => {
    const cur = clampUiZoom(get().config?.editor.ui_zoom);
    await get().setUiZoom(cur - UI_ZOOM_STEP);
  },
  resetUiZoom: async () => {
    await get().setUiZoom(UI_ZOOM_DEFAULT);
  },
}));
