import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "@/lib/config";

const { loadAppConfigMock, saveAppConfigMock, applyUiZoomMock } = vi.hoisted(() => ({
  loadAppConfigMock: vi.fn(),
  saveAppConfigMock: vi.fn(),
  applyUiZoomMock: vi.fn(async (z: number) => Math.max(0.75, Math.min(1.5, Number(z.toFixed(2))))),
}));

vi.mock("@/lib/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config")>("@/lib/config");
  return {
    ...actual,
    loadAppConfig: loadAppConfigMock,
    saveAppConfig: saveAppConfigMock,
  };
});

vi.mock("@/lib/fonts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/fonts")>("@/lib/fonts");
  return {
    ...actual,
    applyUiZoom: applyUiZoomMock,
  };
});

import {
  DEFAULT_EDITOR_FONT_SIZE,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  getEffectiveEditorFontSize,
  useConfigStore,
} from "@/store/configStore";

function makeConfig(uiZoom = 1): AppConfig {
  return {
    llm: {
      provider: "ollama",
      base_url: "http://127.0.0.1:11434",
      model: "qwen2.5-coder:7b",
      providers: [],
    },
    editor: {
      font_size: 14,
      tab_size: 2,
      word_wrap: false,
      theme: "buz-dark",
      ui_zoom: uiZoom,
    },
    workspace: {
      auto_save: true,
      auto_save_delay_ms: 1000,
    },
    terminal: {
      font_size: 13,
      shell: "powershell",
    },
  } as unknown as AppConfig;
}

describe("configStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useConfigStore.setState({
      config: null,
      configPath: null,
      loading: false,
      saving: false,
      error: null,
      settingsOpen: false,
      settingsSection: "ai",
      editorZoomOffset: 0,
    });
  });

  it("increments, decrements, and resets editor font size around default", () => {
    const store = useConfigStore.getState();
    expect(getEffectiveEditorFontSize(undefined, store.editorZoomOffset)).toBe(
      DEFAULT_EDITOR_FONT_SIZE
    );

    store.zoomEditorIn();
    store.zoomEditorIn();
    expect(
      getEffectiveEditorFontSize(undefined, useConfigStore.getState().editorZoomOffset)
    ).toBe(DEFAULT_EDITOR_FONT_SIZE + 2);

    store.zoomEditorOut();
    expect(
      getEffectiveEditorFontSize(undefined, useConfigStore.getState().editorZoomOffset)
    ).toBe(DEFAULT_EDITOR_FONT_SIZE + 1);

    store.resetEditorZoom();
    expect(
      getEffectiveEditorFontSize(undefined, useConfigStore.getState().editorZoomOffset)
    ).toBe(DEFAULT_EDITOR_FONT_SIZE);
  });

  it("clamps zoom safely within min and max bounds", () => {
    const store = useConfigStore.getState();
    for (let i = 0; i < 40; i++) store.zoomEditorIn();
    expect(
      getEffectiveEditorFontSize(undefined, useConfigStore.getState().editorZoomOffset)
    ).toBe(MAX_EDITOR_FONT_SIZE);

    for (let i = 0; i < 60; i++) store.zoomEditorOut();
    expect(
      getEffectiveEditorFontSize(undefined, useConfigStore.getState().editorZoomOffset)
    ).toBe(MIN_EDITOR_FONT_SIZE);
  });

  it("initConfig loads config and handles errors", async () => {
    const cfg = makeConfig();
    loadAppConfigMock.mockResolvedValueOnce({ config: cfg, path: "/cfg/config.toml" });
    await useConfigStore.getState().initConfig();
    expect(useConfigStore.getState().config).toEqual(cfg);
    expect(useConfigStore.getState().configPath).toBe("/cfg/config.toml");
    expect(useConfigStore.getState().loading).toBe(false);

    loadAppConfigMock.mockRejectedValueOnce(new Error("read error"));
    await useConfigStore.getState().initConfig();
    expect(useConfigStore.getState().error).toBe("read error");
    expect(useConfigStore.getState().loading).toBe(false);

    loadAppConfigMock.mockRejectedValueOnce("raw fail");
    await useConfigStore.getState().initConfig();
    expect(useConfigStore.getState().error).toBe("raw fail");
  });

  it("saveConfig persists config, resets editorZoomOffset, and rethrows on failure", async () => {
    const cfg = makeConfig();
    useConfigStore.setState({ editorZoomOffset: 3 });
    saveAppConfigMock.mockResolvedValueOnce({ config: cfg, path: "/cfg/config.toml" });

    await useConfigStore.getState().saveConfig(cfg);
    expect(useConfigStore.getState().config).toEqual(cfg);
    expect(useConfigStore.getState().editorZoomOffset).toBe(0);
    expect(useConfigStore.getState().saving).toBe(false);

    saveAppConfigMock.mockRejectedValueOnce(new Error("disk full"));
    await expect(useConfigStore.getState().saveConfig(cfg)).rejects.toThrow("disk full");
    expect(useConfigStore.getState().error).toBe("disk full");
    expect(useConfigStore.getState().saving).toBe(false);

    saveAppConfigMock.mockRejectedValueOnce("raw save fail");
    await expect(useConfigStore.getState().saveConfig(cfg)).rejects.toThrow("raw save fail");
  });

  it("controls settings drawer open, close, section switching, and toggle", () => {
    const store = useConfigStore.getState();
    store.openSettings("editor");
    expect(useConfigStore.getState().settingsOpen).toBe(true);
    expect(useConfigStore.getState().settingsSection).toBe("editor");

    store.openSettings();
    expect(useConfigStore.getState().settingsSection).toBe("editor");

    store.closeSettings();
    expect(useConfigStore.getState().settingsOpen).toBe(false);

    store.toggleSettings();
    expect(useConfigStore.getState().settingsOpen).toBe(true);
  });

  it("handles UI zoom in, out, reset, no-config early return, same-zoom no-op, and disk save failure", async () => {
    // No config -> applies zoom visually without saving
    await useConfigStore.getState().setUiZoom(1.1);
    expect(applyUiZoomMock).toHaveBeenCalledWith(1.1);
    expect(saveAppConfigMock).not.toHaveBeenCalled();

    // With config -> zoomUiIn persists
    const cfg = makeConfig(1.0);
    useConfigStore.setState({ config: cfg });
    saveAppConfigMock.mockImplementationOnce(async (next: AppConfig) => ({
      config: next,
      path: "/cfg/config.toml",
    }));
    await useConfigStore.getState().zoomUiIn();
    expect(useConfigStore.getState().config?.editor.ui_zoom).toBeGreaterThan(1.0);
    expect(saveAppConfigMock).toHaveBeenCalledTimes(1);

    // Same zoom -> no-op save
    const currentZoom = useConfigStore.getState().config!.editor.ui_zoom!;
    await useConfigStore.getState().setUiZoom(currentZoom);
    expect(saveAppConfigMock).toHaveBeenCalledTimes(1);

    // zoomUiOut with disk save error -> keeps live zoom without throwing
    saveAppConfigMock.mockRejectedValueOnce(new Error("readonly"));
    await useConfigStore.getState().zoomUiOut();
    expect(useConfigStore.getState().config?.editor.ui_zoom).toBe(1.0);

    // resetUiZoom
    useConfigStore.setState({ config: makeConfig(1.2) });
    saveAppConfigMock.mockImplementationOnce(async (next: AppConfig) => ({
      config: next,
      path: "/cfg/config.toml",
    }));
    await useConfigStore.getState().resetUiZoom();
    expect(useConfigStore.getState().config?.editor.ui_zoom).toBe(1.0);
  });
});
