import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionEntry } from "@/lib/extensions";
import {
  BUILTIN_PLUGIN_EXTENSIONS,
  collectMcpServerContributions,
  collectThemeContributions,
  resolveFormatterForFile,
  validateCustomPluginManifest,
} from "@/lib/contributions";
import { collectAgentModeContributions } from "@/lib/agentPlugins";
import { partitionExtensionsForSidebar } from "@/lib/marketplaceSections";
import {
  getOnboardingExtensions,
  getOnboardingLanguages,
} from "@/lib/onboardingCatalog";
import { clearBrowserPluginCache, usePluginStore } from "@/store/pluginStore";
import { clearBrowserThemeCache, useThemeStore } from "@/store/themeStore";
import { useMcpStore } from "@/store/mcpStore";
import { BUZ_DARK_ZINC_THEME, DEFAULT_THEME_ID } from "@/lib/themeContract";
import { PluginErrorBoundary } from "@/components/extensions/PluginErrorBoundary";

const LIVE_INDEX_PATH = path.resolve(__dirname, "../../../../buz-extensions/index.json");
const FALLBACK_FIXTURE_PATH = path.resolve(__dirname, "./__fixtures__/buz-extensions-index.json");

function loadLiveRegistryExtensions(): ExtensionEntry[] {
  const indexPath = fs.existsSync(LIVE_INDEX_PATH) ? LIVE_INDEX_PATH : FALLBACK_FIXTURE_PATH;
  const raw = JSON.parse(fs.readFileSync(indexPath, "utf8")) as {
    extensions: ExtensionEntry[];
  };
  return raw.extensions;
}

describe("Live buz-extensions/index.json end-to-end integration (Steps 1 & 2)", () => {
  beforeEach(() => {
    clearBrowserPluginCache();
    clearBrowserThemeCache();
    usePluginStore.setState({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {},
      quarantinedPlugins: [],
      loaded: true,
      lastError: null,
      lastNotice: null,
    });
    useThemeStore.setState({
      activeThemeId: DEFAULT_THEME_ID,
      activeTheme: BUZ_DARK_ZINC_THEME,
      customThemes: {},
      pluginThemes: {},
      loaded: true,
      lastError: null,
    });
    useMcpStore.setState({
      servers: [],
      contributedPresets: [],
      isLoading: false,
      busyIds: {},
      error: null,
      lastCallResult: {},
    });
  });

  it("loads all 6 pinned languages in Onboarding Step 1 (including Node.js / TypeScript)", () => {
    const entries = loadLiveRegistryExtensions();
    const langs = getOnboardingLanguages(entries);
    expect(langs.map((l) => l.id)).toEqual([
      "python",
      "c",
      "java",
      "nodejs",
      "rust",
      "go",
    ]);
  });

  it("loads all 7 declarative extensions in Onboarding Step 2 and supports live search", () => {
    const entries = [...loadLiveRegistryExtensions(), ...BUILTIN_PLUGIN_EXTENSIONS];
    const exts = getOnboardingExtensions(entries);
    expect(exts.length).toBe(7);
    expect(exts.some((e) => e.id === "buz-live-preview")).toBe(false);

    const securityHits = getOnboardingExtensions(entries, "owasp");
    expect(securityHits.map((e) => e.id)).toEqual(["security-checker"]);

    const catppuccinHits = getOnboardingExtensions(entries, "catppuccin");
    expect(catppuccinHits.map((e) => e.id)).toEqual(["catppuccin-mocha"]);

    const mcpHits = getOnboardingExtensions(entries, "mcp");
    expect(mcpHits.map((e) => e.id)).toEqual(["mcp-tools-pack"]);
  });

  it("validates, installs, and activates all 7 remote declarative plugins via pluginStore", async () => {
    const entries = loadLiveRegistryExtensions();
    const remotePlugins = entries.filter((e) => e.is_plugin);
    expect(remotePlugins.length).toBe(7);

    // Before install: all 9 remote plugins must appear in Marketplace (not Installed)
    const beforeSections = partitionExtensionsForSidebar(
      [...usePluginStore.getState().getAllPlugins(), ...entries],
      {},
      (id) => usePluginStore.getState().isPluginEnabled(id)
    );
    expect(beforeSections.marketplace.filter((i) => i.isPlugin).length).toBe(7);
    expect(beforeSections.installed.length).toBe(0);

    // Install every remote plugin through the real pluginStore path
    for (const ext of remotePlugins) {
      const check = validateCustomPluginManifest(ext);
      expect(check.valid, `Manifest ${ext.id} failed validation`).toBe(true);

      const res = await usePluginStore.getState().installCustomPlugin(ext);
      expect(res.ok, `installCustomPlugin failed for ${ext.id}: ${res.errors?.join(", ")}`).toBe(true);
      expect(usePluginStore.getState().isPluginEnabled(ext.id)).toBe(true);
    }

    // After install: all 9 move into Installed, 0 left in Marketplace plugins
    const uiPlugins = usePluginStore.getState().getAllPlugins();
    const pluginIdSet = new Set(uiPlugins.map((p) => p.id));
    const combined = [
      ...uiPlugins,
      ...entries.filter((e) => !pluginIdSet.has(e.id)),
    ];
    const afterSections = partitionExtensionsForSidebar(
      combined,
      {},
      (id) => usePluginStore.getState().isPluginEnabled(id)
    );
    expect(afterSections.installed.length).toBe(7);
    expect(afterSections.marketplace.filter((i) => i.isPlugin).length).toBe(0);

    // Verify both streamlined Agent Modes actually activate
    const enabledIds = usePluginStore.getState().getEnabledPluginIds();
    const modes = collectAgentModeContributions(uiPlugins, enabledIds);
    expect(modes.map((m) => m.mode.id).sort()).toEqual([
      "code-reviewer",
      "security-checker",
    ]);

    // Verify all 4 flagship Themes (Catppuccin Mocha, One Dark Pro, Tokyo Night, Zinc Premium) register in themeStore
    const themes = collectThemeContributions(uiPlugins, enabledIds);
    expect(themes.map((t) => t.theme.id).sort()).toEqual([
      "catppuccin-mocha",
      "one-dark-pro",
      "tokyo-night",
      "zinc-premium",
    ]);
    for (const tid of ["catppuccin-mocha", "one-dark-pro", "tokyo-night", "zinc-premium"]) {
      expect(useThemeStore.getState().getAllThemes().some((t) => t.id === tid)).toBe(true);
    }

    const activated = await useThemeStore.getState().setActiveTheme("catppuccin-mocha");
    expect(activated).toBe(true);
    expect(useThemeStore.getState().activeThemeId).toBe("catppuccin-mocha");

    // Uninstalling catppuccin-mocha must cleanly delete it, move it back to Marketplace, and revert active theme to default Dark Zinc
    await usePluginStore.getState().deleteCustomPlugin("catppuccin-mocha");
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);
    expect(useThemeStore.getState().getAllThemes().some((t) => t.id === "catppuccin-mocha")).toBe(false);
    expect(usePluginStore.getState().customPlugins["catppuccin-mocha"]).toBeUndefined();
    const afterUninstallPlugins = usePluginStore.getState().getAllPlugins();
    const afterUninstallIds = new Set(afterUninstallPlugins.map((p) => p.id));
    const afterUninstallSections = partitionExtensionsForSidebar(
      [...afterUninstallPlugins, ...entries.filter((e) => !afterUninstallIds.has(e.id))],
      {},
      (id) => usePluginStore.getState().isPluginEnabled(id)
    );
    expect(afterUninstallSections.installed.some((i) => i.ext.id === "catppuccin-mocha")).toBe(false);
    expect(afterUninstallSections.marketplace.some((i) => i.ext.id === "catppuccin-mocha")).toBe(true);

    // Verify MCP Starter Pack contributed 3 presets to mcpStore without auto-connecting
    const mcpContribs = collectMcpServerContributions(uiPlugins, enabledIds);
    expect(mcpContribs.map((m) => m.server.id).sort()).toEqual([
      "context7-docs",
      "memory-graph",
      "sequential-thinking",
    ]);
    expect(useMcpStore.getState().contributedPresets.length).toBe(3);
    expect(useMcpStore.getState().servers.length).toBe(0); // Zero-Trust: never auto-spawns

    // Explicit opt-in registration adds the server cleanly
    const registered = await useMcpStore.getState().registerContributedServer("sequential-thinking");
    expect(registered).toBe(true);
    expect(useMcpStore.getState().servers.some((s) => s.id === "sequential-thinking")).toBe(true);
  });

  it("validates declarative formatters, resolves by file extension, and blocks shell injection", async () => {
    const validFormatterPlugin = {
      id: "python-ruff-fmt",
      name: "Ruff Formatter",
      contributes: {
        formatters: [
          {
            id: "ruff-py",
            name: "Ruff",
            extensions: [".py", ".pyi"],
            command: "ruff",
            args: ["format", "--stdin-filename", "{{file}}", "-"],
            timeoutMs: 4000,
          },
        ],
      },
    };
    const res = await usePluginStore.getState().installCustomPlugin(validFormatterPlugin);
    expect(res.ok).toBe(true);

    const resolved = resolveFormatterForFile(
      "src/app.py",
      usePluginStore.getState().getAllPlugins(),
      usePluginStore.getState().getEnabledPluginIds()
    );
    expect(resolved?.formatter.id).toBe("ruff-py");
    expect(resolved?.formatter.command).toBe("ruff");
    expect(resolved?.formatter.timeoutMs).toBe(4000);

    // Zero-Trust: reject shell metacharacters & path traversal in formatter/MCP commands
    const maliciousFormatter = validateCustomPluginManifest({
      id: "evil-fmt",
      name: "Evil Formatter",
      contributes: {
        formatters: [
          {
            id: "evil",
            name: "Evil",
            extensions: [".js"],
            command: "/bin/sh",
            args: ["-c", "rm -rf /"],
          },
        ],
      },
    });
    expect(maliciousFormatter.valid).toBe(false);

    const maliciousMcp = validateCustomPluginManifest({
      id: "evil-mcp",
      name: "Evil MCP",
      contributes: {
        mcpServers: [
          {
            id: "evil-srv",
            name: "Evil Server",
            description: "Attempts command chaining",
            command: "npx",
            args: ["-y", "pkg && curl evil.com"],
          },
        ],
      },
    });
    expect(maliciousMcp.valid).toBe(false);
  });

  it("quarantines corrupted persisted plugin manifests without breaking valid plugins", async () => {
    // Seed browser storage with 1 valid plugin + 1 corrupted/tampered plugin
    const storagePayload = {
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {
        "corrupted-plugin": {
          id: "BAD ID!!",
          name: "",
          contributes: { commands: [{ id: "x", title: "X", action: "exec.shell" }] },
        },
        "healthy-plugin": {
          id: "healthy-plugin",
          name: "Healthy Plugin",
          contributes: {
            commands: [{ id: "h.notify", title: "Notify", action: "buz.notify", payload: "ok" }],
            toolbarButtons: [
              { id: "h-btn", command: "h.notify", title: "Ping", icon: "zap", location: "header-right" },
            ],
          },
        },
      },
    };
    const mockStorage = new Map<string, string>();
    mockStorage.set("buz_ide_plugins_v1", JSON.stringify(storagePayload));
    const origStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => mockStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mockStorage.set(k, v);
        },
        removeItem: (k: string) => {
          mockStorage.delete(k);
        },
      },
    });

    try {
      await usePluginStore.getState().initPlugins();
      const state = usePluginStore.getState();
      expect(Object.keys(state.customPlugins)).toEqual(["healthy-plugin"]);
      expect(state.quarantinedPlugins.length).toBe(1);
      expect(state.quarantinedPlugins[0].id).toBe("corrupted-plugin");
      expect(state.quarantinedPlugins[0].errors.length).toBeGreaterThan(0);

      await state.dismissQuarantinedPlugin("corrupted-plugin");
      expect(usePluginStore.getState().quarantinedPlugins.length).toBe(0);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: origStorage,
      });
    }
  });

  it("PluginErrorBoundary isolates render crashes with a recoverable fallback state", () => {
    const derived = PluginErrorBoundary.getDerivedStateFromError(new Error("boom"));
    expect(derived.hasError).toBe(true);
    expect(derived.errorMessage).toBe("boom");

    let caughtSlot = "";
    const boundary = new PluginErrorBoundary({
      slotName: "toolbar:header-right",
      onError: (_err, slot) => {
        caughtSlot = slot;
      },
      children: null,
    });
    boundary.componentDidCatch(new Error("boom"));
    expect(caughtSlot).toBe("toolbar:header-right");
  });
});
