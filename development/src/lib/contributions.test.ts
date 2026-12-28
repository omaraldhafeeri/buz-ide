import { describe, expect, it } from "vitest";
import {
  BUILTIN_PLUGIN_EXTENSIONS,
  collectStatusBarContributions,
  collectToolbarContributions,
  ContributionEvalContext,
  isWebPreviewableFile,
  validateCustomPluginManifest,
} from "./contributions";
import { clearBrowserPluginCache, usePluginStore } from "@/store/pluginStore";

const BASE_CTX: ContributionEvalContext = {
  hasWorkspace: true,
  hasRootPath: true,
  hasActiveFile: true,
  isWebFile: true,
  livePreviewOpen: false,
  livePreviewPort: null,
  terminalOpen: false,
  splitActive: false,
  activeThemeName: "Buz Dark Zinc",
};

describe("UI Contribution Points & Plug-in/Plug-out System (Phase 3)", () => {
  it("plugs Live Preview toolbar button and Go Live status bar item when enabled and unplugs both when disabled", () => {
    const enabledSet = new Set(["buz-live-preview"]);
    const toolbar = collectToolbarContributions(
      BUILTIN_PLUGIN_EXTENSIONS,
      enabledSet,
      "header-right",
      BASE_CTX
    );
    const status = collectStatusBarContributions(
      BUILTIN_PLUGIN_EXTENSIONS,
      enabledSet,
      "right",
      BASE_CTX
    );

    expect(toolbar.length).toBe(1);
    expect(toolbar[0].extensionId).toBe("buz-live-preview");
    expect(toolbar[0].button.icon).toBe("globe");
    expect(status.length).toBe(1);
    expect(status[0].label).toBe("Go Live");

    // Disable Live Preview -> both disappear immediately
    const emptySet = new Set<string>();
    expect(
      collectToolbarContributions(BUILTIN_PLUGIN_EXTENSIONS, emptySet, "header-right", BASE_CTX)
    ).toHaveLength(0);
    expect(
      collectStatusBarContributions(BUILTIN_PLUGIN_EXTENSIONS, emptySet, "right", BASE_CTX)
    ).toHaveLength(0);
  });

  it("interpolates active Live Preview port in contributions", () => {
    const enabledSet = new Set(["buz-live-preview"]);
    const status = collectStatusBarContributions(
      BUILTIN_PLUGIN_EXTENSIONS,
      enabledSet,
      "right",
      {
        ...BASE_CTX,
        livePreviewOpen: true,
        livePreviewPort: 5512,
        activeThemeName: "Buz Light Zinc",
      }
    );
    expect(status.map((s) => s.label)).toEqual(["Port 5512"]);
  });

  it("validates custom UI plugin manifests and blocks unsupported command actions or bad IDs", () => {
    const bad = validateCustomPluginManifest({
      id: "../bad-plugin",
      name: "Evil",
      contributes: {
        commands: [{ id: "evil.run", title: "Run", action: "shell.exec" }],
        toolbarButtons: [
          { id: "btn", command: "evil.run", title: "Run", icon: "zap", location: "header-right" },
        ],
      },
    });
    expect(bad.valid).toBe(false);

    const good = validateCustomPluginManifest({
      id: "hello-rocket",
      name: "Hello Rocket",
      description: "Adds a rocket notification button to the header toolbar.",
      contributes: {
        commands: [
          {
            id: "hello.rocket",
            title: "Launch Rocket",
            action: "buz.notify",
            payload: "Rocket launched from custom plug-in!",
          },
        ],
        toolbarButtons: [
          {
            id: "rocket-btn",
            command: "hello.rocket",
            title: "Launch Rocket",
            icon: "rocket",
            location: "header-right",
            when: "always",
          },
        ],
      },
    });
    expect(good.valid).toBe(true);
  });

  it("persists enable/disable for built-in and optional plugins plus custom plugin install/delete", async () => {
    clearBrowserPluginCache();
    usePluginStore.setState({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {},
      loaded: false,
      lastError: null,
      lastNotice: null,
    });

    await usePluginStore.getState().initPlugins();
    expect(usePluginStore.getState().isPluginEnabled("buz-live-preview")).toBe(true);
    // Disable Live Preview
    await usePluginStore.getState().setPluginEnabled("buz-live-preview", false);
    expect(usePluginStore.getState().isPluginEnabled("buz-live-preview")).toBe(false);

    // Re-enable Live Preview
    await usePluginStore.getState().setPluginEnabled("buz-live-preview", true);
    expect(usePluginStore.getState().isPluginEnabled("buz-live-preview")).toBe(true);

    // Install custom plugin -> enabled immediately
    const res = await usePluginStore.getState().installCustomPlugin({
      id: "quick-split-btn",
      name: "Quick Split",
      contributes: {
        commands: [
          { id: "quick.split", title: "Split Right", action: "buz.editor.splitHorizontal" },
        ],
        toolbarButtons: [
          { id: "split-btn", command: "quick.split", title: "Split Editor", icon: "columns", location: "header-right" },
        ],
      },
    });
    expect(res.ok).toBe(true);
    expect(usePluginStore.getState().isPluginEnabled("quick-split-btn")).toBe(true);

    // Delete custom plugin
    await usePluginStore.getState().deleteCustomPlugin("quick-split-btn");
    expect(usePluginStore.getState().isPluginEnabled("quick-split-btn")).toBe(false);
  });

  it("hides Live Preview and Go Live on non-web files (C, Java, Python, Rust) and shows them on web files", () => {
    expect(isWebPreviewableFile("index.html")).toBe(true);
    expect(isWebPreviewableFile("styles.css")).toBe(true);
    expect(isWebPreviewableFile("src/App.tsx")).toBe(true);
    expect(isWebPreviewableFile("calculator.c")).toBe(false);
    expect(isWebPreviewableFile("Main.java")).toBe(false);
    expect(isWebPreviewableFile("app.py")).toBe(false);
    expect(isWebPreviewableFile("main.rs")).toBe(false);
    expect(isWebPreviewableFile(null)).toBe(false);

    const enabledSet = new Set(["buz-live-preview"]);
    const cFileCtx: ContributionEvalContext = {
      ...BASE_CTX,
      isWebFile: false,
      livePreviewOpen: false,
    };
    expect(
      collectToolbarContributions(BUILTIN_PLUGIN_EXTENSIONS, enabledSet, "header-right", cFileCtx)
    ).toHaveLength(0);
    expect(
      collectStatusBarContributions(BUILTIN_PLUGIN_EXTENSIONS, enabledSet, "right", cFileCtx)
    ).toHaveLength(0);

    // If Live Preview is already open, keep the toggle visible so the user can close it
    const activePreviewOtherTabCtx: ContributionEvalContext = {
      ...cFileCtx,
      livePreviewOpen: true,
      livePreviewPort: 5500,
    };
    expect(
      collectToolbarContributions(
        BUILTIN_PLUGIN_EXTENSIONS,
        enabledSet,
        "header-right",
        activePreviewOtherTabCtx
      )
    ).toHaveLength(1);
    expect(
      collectStatusBarContributions(
        BUILTIN_PLUGIN_EXTENSIONS,
        enabledSet,
        "right",
        activePreviewOtherTabCtx
      )
    ).toHaveLength(1);
  });
});
