import { beforeEach, describe, expect, it } from "vitest";
import type { ExtensionEntry } from "@/lib/extensions";
import {
  buildDefaultExtensionSchema,
  clearBrowserExtensionSettingsCache,
  compactSettingsOverrides,
  getDefaultSettingsForSchema,
  getModifiedSettingKeys,
  getOrderedSettingFields,
  resolveEffectiveSettings,
  resolveExtensionSettingsSchema,
  validateSettingValue,
} from "@/lib/extensionSettings";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

const pythonExt: ExtensionEntry = {
  id: "python",
  name: "Python",
  subtitle: "Portable CPython Toolchain",
  category: "language",
  version: "3.13.2",
  description: "Portable Python runtime",
  publisher: "Python Software Foundation",
  homepage: "https://python.org",
  license: "PSF-2.0",
  official_source: true,
  detect: { binaries: ["python3", "python"], version_args: ["--version"] },
  run_commands: { ".py": "python3 \"${file}\"" },
  env: {},
  platforms: {},
};

const customSchemaExt: ExtensionEntry = {
  id: "live-preview-plugin",
  name: "Live Preview",
  category: "tool",
  version: "1.0.0",
  description: "Live preview server plugin",
  publisher: "Buz Team",
  homepage: "https://buz.dev",
  license: "MIT",
  official_source: true,
  detect: { binaries: [], version_args: [] },
  platforms: {},
  contributes: {
    configuration: {
      title: "Live Preview Configuration",
      properties: {
        port: {
          type: "number",
          title: "Server Port",
          description: "Local HTTP port for live preview.",
          default: 5500,
          minimum: 1024,
          maximum: 65535,
          order: 1,
          group: "Server",
        },
        autoReload: {
          type: "boolean",
          title: "Auto Reload on Save",
          default: true,
          order: 2,
          group: "Server",
        },
        bindHost: {
          type: "enum",
          title: "Bind Interface",
          default: "127.0.0.1",
          enum: ["127.0.0.1", "localhost"],
          enumDescriptions: ["Loopback IPv4", "Localhost hostname"],
          order: 3,
          group: "Network",
        },
        apiToken: {
          type: "string",
          title: "Preview Token",
          default: "",
          secret: true,
          pattern: "^[A-Za-z0-9_-]{4,32}$",
          order: 4,
          group: "Security",
        },
        ignoredGlobs: {
          type: "array",
          title: "Ignored Paths",
          default: ["node_modules", ".git"],
          order: 5,
          group: "Server",
        },
      },
    },
  },
};

describe("extensionSettings schema, validation, overrides & store persistence", () => {
  beforeEach(() => {
    clearBrowserExtensionSettingsCache();
    useExtensionsStore.setState({
      extensions: [pythonExt, customSchemaExt],
      statuses: {},
      settingsById: {},
      settingsLoaded: false,
      savingSettingsIds: {},
      error: null,
    });
    useWorkspaceStore.setState({
      openTabs: [],
      activeTabId: null,
    });
  });

  it("synthesizes a rich default schema when an extension omits contributes.configuration", () => {
    const schema = resolveExtensionSettingsSchema(pythonExt);
    expect(schema.title).toBe("Python Settings");
    expect(schema.properties.enabled.type).toBe("boolean");
    expect(schema.properties.runtimeSource.type).toBe("enum");
    expect(schema.properties.runTimeoutSeconds.type).toBe("number");
    expect(schema.properties.extraEnv.type).toBe("array");

    const ordered = getOrderedSettingFields(schema);
    expect(ordered[0].key).toBe("enabled");
    expect(ordered[1].key).toBe("runtimeSource");
  });

  it("uses declared contributes.configuration when present on manifest", () => {
    const schema = resolveExtensionSettingsSchema(customSchemaExt);
    expect(schema.title).toBe("Live Preview Configuration");
    expect(Object.keys(schema.properties)).toEqual([
      "port",
      "autoReload",
      "bindHost",
      "apiToken",
      "ignoredGlobs",
    ]);
  });

  it("validates boolean, number bounds, enum options, regex patterns, and arrays strictly", () => {
    const schema = resolveExtensionSettingsSchema(customSchemaExt);
    expect(validateSettingValue(schema.properties.port, 8080).valid).toBe(true);
    expect(validateSettingValue(schema.properties.port, 80).valid).toBe(false);
    expect(validateSettingValue(schema.properties.port, 70000).valid).toBe(false);
    expect(validateSettingValue(schema.properties.port, Number.NaN).valid).toBe(false);

    expect(validateSettingValue(schema.properties.bindHost, "localhost").valid).toBe(true);
    expect(validateSettingValue(schema.properties.bindHost, "0.0.0.0").valid).toBe(false);

    expect(validateSettingValue(schema.properties.apiToken, "").valid).toBe(true);
    expect(validateSettingValue(schema.properties.apiToken, "ab").valid).toBe(false);
    expect(validateSettingValue(schema.properties.apiToken, "tok_1234").valid).toBe(true);

    expect(validateSettingValue(schema.properties.ignoredGlobs, ["dist"]).valid).toBe(true);
    expect(
      validateSettingValue(schema.properties.ignoredGlobs, "not-an-array" as never).valid
    ).toBe(false);
  });

  it("compacts overrides to non-default values and detects modified keys accurately", () => {
    const schema = buildDefaultExtensionSchema(pythonExt);
    const defaults = getDefaultSettingsForSchema(schema);
    expect(getModifiedSettingKeys(schema, defaults)).toEqual([]);

    const compacted = compactSettingsOverrides(schema, {
      ...defaults,
      runtimeSource: "buz-portable",
      runTimeoutSeconds: 120,
    });
    expect(compacted).toEqual({
      runtimeSource: "buz-portable",
      runTimeoutSeconds: 120,
    });
    expect(getModifiedSettingKeys(schema, compacted)).toEqual([
      "runtimeSource",
      "runTimeoutSeconds",
    ]);

    const effective = resolveEffectiveSettings(schema, {
      runtimeSource: "invalid-option",
      runTimeoutSeconds: 90,
    });
    expect(effective.runtimeSource).toBe("auto"); // invalid override ignored safely
    expect(effective.runTimeoutSeconds).toBe(90);
  });

  it("persists per-extension settings independently in extensionsStore and supports single + full reset", async () => {
    const store = useExtensionsStore.getState();

    // Update valid setting
    const res1 = await store.updateExtensionSetting(customSchemaExt, "port", 4000);
    expect(res1.ok).toBe(true);
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toEqual({
      port: 4000,
    });

    // Reject invalid setting without mutating state
    const resBad = await store.updateExtensionSetting(customSchemaExt, "port", 99);
    expect(resBad.ok).toBe(false);
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toEqual({
      port: 4000,
    });

    // Update another setting
    await useExtensionsStore
      .getState()
      .updateExtensionSetting(customSchemaExt, "autoReload", false);
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toEqual({
      port: 4000,
      autoReload: false,
    });

    // Reload from browser storage to verify persistence across reloads
    useExtensionsStore.setState({ settingsById: {}, settingsLoaded: false });
    await useExtensionsStore.getState().loadSettings();
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toEqual({
      port: 4000,
      autoReload: false,
    });

    // Single key reset
    await useExtensionsStore.getState().resetExtensionSetting(customSchemaExt, "port");
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toEqual({
      autoReload: false,
    });

    // Full reset
    await useExtensionsStore.getState().resetAllExtensionSettings("live-preview-plugin");
    expect(useExtensionsStore.getState().settingsById["live-preview-plugin"]).toBeUndefined();
  });

  it("opens extension tab directly on the settings sub-section without opening config.json", () => {
    useWorkspaceStore.getState().openExtensionTab("python", "Python", true, "settings");
    let state = useWorkspaceStore.getState();
    expect(state.activeTabId).toBe("ext:python");
    expect(state.openTabs).toHaveLength(1);
    expect(state.openTabs[0].extensionSection).toBe("settings");
    expect(state.openTabs[0].isPreview).toBe(false);

    // Switching section via setExtensionTabSection updates active tab cleanly
    useWorkspaceStore.getState().setExtensionTabSection("python", "details");
    state = useWorkspaceStore.getState();
    expect(state.openTabs[0].extensionSection).toBe("details");

    // Clicking settings gear again focuses existing tab and switches back to settings
    useWorkspaceStore.getState().openExtensionTab("python", "Python", true, "settings");
    state = useWorkspaceStore.getState();
    expect(state.openTabs).toHaveLength(1);
    expect(state.openTabs[0].extensionSection).toBe("settings");
  });
});
