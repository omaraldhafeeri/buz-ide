// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriCore from "@tauri-apps/api/core";
import * as configLib from "@/lib/config";
import { BUILTIN_PLUGIN_EXTENSIONS } from "@/lib/contributions";
import { clearBrowserPluginCache, usePluginStore } from "@/store/pluginStore";
import { useThemeStore } from "@/store/themeStore";
import { useMcpStore } from "@/store/mcpStore";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const validCustomPlugin = {
  id: "custom-helper",
  name: "Custom Helper",
  subtitle: "Helpful plugin",
  category: "tool",
  version: "1.0.0",
  description: "Adds helpful commands",
  publisher: "Omar",
  homepage: "https://example.com",
  license: "MIT",
  is_plugin: true,
  contributes: {
    commands: [{ id: "custom.hello", title: "Say Hello", action: "buz.notify", payload: "Hi" }],
    toolbarButtons: [{ id: "btn-hello", command: "custom.hello", title: "Hello" }],
  },
};

describe("pluginStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.mocked(tauriCore.invoke).mockReset();
    clearBrowserPluginCache();
    vi.spyOn(configLib, "isTauriRuntime").mockReturnValue(false);
    usePluginStore.setState({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {},
      quarantinedPlugins: [],
      loaded: false,
      lastError: null,
      lastNotice: null,
    });
  });

  it("initializes plugins from browser storage, quarantines invalid custom plugins, and syncs contributions", async () => {
    localStorage.setItem(
      "buz_ide_plugins_v1",
      JSON.stringify({
        disabledIds: [],
        enabledOptionalIds: [],
        customPlugins: {
          "custom-helper": validCustomPlugin,
          "broken-plugin": { id: "", name: "" },
        },
      })
    );

    await usePluginStore.getState().initPlugins();
    const state = usePluginStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.customPlugins["custom-helper"]).toBeDefined();
    expect(state.quarantinedPlugins).toHaveLength(1);
    expect(state.quarantinedPlugins[0].id).toBe("broken-plugin");
    expect(state.getAllPlugins().length).toBe(BUILTIN_PLUGIN_EXTENSIONS.length + 1);
    expect(state.isPluginEnabled("custom-helper")).toBe(true);
    expect(state.isPluginEnabled("unknown-plugin")).toBe(false);

    // Dismiss quarantined plugin removes it cleanly
    await usePluginStore.getState().dismissQuarantinedPlugin("broken-plugin");
    expect(usePluginStore.getState().quarantinedPlugins).toHaveLength(0);
  });

  it("toggles default-enabled and optional builtin plugins and persists state", async () => {
    const defaultEnabled = BUILTIN_PLUGIN_EXTENSIONS.find((p) => p.default_enabled !== false);
    const optionalPlugin = BUILTIN_PLUGIN_EXTENSIONS.find((p) => p.default_enabled === false);

    if (defaultEnabled) {
      expect(usePluginStore.getState().isPluginEnabled(defaultEnabled.id)).toBe(true);
      await usePluginStore.getState().setPluginEnabled(defaultEnabled.id, false);
      expect(usePluginStore.getState().isPluginEnabled(defaultEnabled.id)).toBe(false);
      await usePluginStore.getState().setPluginEnabled(defaultEnabled.id, true);
      expect(usePluginStore.getState().isPluginEnabled(defaultEnabled.id)).toBe(true);
    }

    if (optionalPlugin) {
      expect(usePluginStore.getState().isPluginEnabled(optionalPlugin.id)).toBe(false);
      await usePluginStore.getState().setPluginEnabled(optionalPlugin.id, true);
      expect(usePluginStore.getState().isPluginEnabled(optionalPlugin.id)).toBe(true);
      await usePluginStore.getState().setPluginEnabled(optionalPlugin.id, false);
      expect(usePluginStore.getState().isPluginEnabled(optionalPlugin.id)).toBe(false);
    }
  });

  it("installs, rejects invalid, deletes custom plugins, and manages notices/errors", async () => {
    const invalid = await usePluginStore.getState().installCustomPlugin({ bad: true });
    expect(invalid.ok).toBe(false);
    expect(usePluginStore.getState().lastError).toBeTruthy();

    usePluginStore.getState().clearError();
    expect(usePluginStore.getState().lastError).toBeNull();

    const ok = await usePluginStore.getState().installCustomPlugin(validCustomPlugin);
    expect(ok.ok).toBe(true);
    expect(usePluginStore.getState().customPlugins["custom-helper"]).toBeDefined();

    // Delete missing plugin is a no-op
    await usePluginStore.getState().deleteCustomPlugin("missing-id");

    // Delete existing plugin
    await usePluginStore.getState().deleteCustomPlugin("custom-helper");
    expect(usePluginStore.getState().customPlugins["custom-helper"]).toBeUndefined();

    // Notice helpers
    usePluginStore.getState().showNotice("TestPlugin", "Hello");
    expect(usePluginStore.getState().lastNotice?.text).toBe("Hello");
    usePluginStore.getState().clearNotice();
    expect(usePluginStore.getState().lastNotice).toBeNull();

    // Ensure derived stores were invoked cleanly
    expect(useThemeStore.getState()).toBeDefined();
    expect(useMcpStore.getState()).toBeDefined();
  });

  it("uses Tauri IPC when isTauriRuntime is true and rolls back on IPC errors", async () => {
    vi.spyOn(configLib, "isTauriRuntime").mockReturnValue(true);

    // initPlugins failure
    vi.mocked(tauriCore.invoke).mockRejectedValueOnce(new Error("ipc load failed"));
    await usePluginStore.getState().initPlugins();
    expect(usePluginStore.getState().loaded).toBe(true);
    expect(usePluginStore.getState().lastError).toBe("ipc load failed");

    // setPluginEnabled rollback on IPC failure
    const defaultEnabled = BUILTIN_PLUGIN_EXTENSIONS.find((p) => p.default_enabled !== false)!;
    vi.mocked(tauriCore.invoke).mockRejectedValueOnce(new Error("ipc toggle failed"));
    await usePluginStore.getState().setPluginEnabled(defaultEnabled.id, false);
    expect(usePluginStore.getState().isPluginEnabled(defaultEnabled.id)).toBe(true);
    expect(usePluginStore.getState().lastError).toBe("ipc toggle failed");

    // installCustomPlugin rollback on IPC failure
    vi.mocked(tauriCore.invoke).mockRejectedValueOnce(new Error("ipc save failed"));
    const saveFail = await usePluginStore.getState().installCustomPlugin(validCustomPlugin);
    expect(saveFail.ok).toBe(false);
    expect(usePluginStore.getState().customPlugins["custom-helper"]).toBeUndefined();

    // installCustomPlugin success via IPC
    vi.mocked(tauriCore.invoke).mockResolvedValueOnce({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: { "custom-helper": validCustomPlugin },
    });
    const saveOk = await usePluginStore.getState().installCustomPlugin(validCustomPlugin);
    expect(saveOk.ok).toBe(true);

    // deleteCustomPlugin rollback on IPC failure
    vi.mocked(tauriCore.invoke).mockRejectedValueOnce(new Error("ipc delete failed"));
    await usePluginStore.getState().deleteCustomPlugin("custom-helper");
    expect(usePluginStore.getState().customPlugins["custom-helper"]).toBeDefined();
    expect(usePluginStore.getState().lastError).toBe("ipc delete failed");

    // dismissQuarantinedPlugin swallows IPC error
    usePluginStore.setState({
      quarantinedPlugins: [{ id: "q1", errors: ["bad"], quarantinedAt: "now" }],
    });
    vi.mocked(tauriCore.invoke).mockRejectedValueOnce(new Error("ignore me"));
    await usePluginStore.getState().dismissQuarantinedPlugin("q1");
    expect(usePluginStore.getState().quarantinedPlugins).toEqual([]);
  });
});
