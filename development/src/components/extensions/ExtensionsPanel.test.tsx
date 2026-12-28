// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ExtensionsPanel } from "./ExtensionsPanel";
import { useExtensionsStore } from "@/store/extensionsStore";
import { usePluginStore } from "@/store/pluginStore";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function renderPanel() {
  return render(
    <TooltipProvider>
      <ExtensionsPanel />
    </TooltipProvider>
  );
}

describe("ExtensionsPanel component", () => {
  beforeEach(() => {
    useConfigStore.setState({ config: null, configPath: null });
    useWorkspaceStore.setState({ activeTabId: null, openExtensionTab: vi.fn() });
    useExtensionsStore.setState({
      extensions: [
        {
          id: "rust-pack",
          name: "Rust Language Pack",
          publisher: "Buz Official",
          description: "Cargo, rust-analyzer, and GDB debugging support",
          category: "language",
          version: "1.0.0",
        } as never,
        {
          id: "python-pack",
          name: "Python Pack",
          publisher: "Buz Official",
          description: "Python 3 interpreter and Pyright LSP",
          category: "language",
          version: "1.0.0",
        } as never,
      ],
      statuses: {},
      settingsById: {},
      searchQuery: "",
      isLoading: false,
      busyIds: {},
      progressById: {},
      error: null,
      hasLoadedOnce: true,
      refreshRegistry: vi.fn().mockResolvedValue(undefined),
      install: vi.fn().mockResolvedValue(undefined),
      uninstall: vi.fn().mockResolvedValue(undefined),
      cancelInstall: vi.fn().mockResolvedValue(undefined),
      clearError: vi.fn(),
    });
    usePluginStore.setState({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {},
      quarantinedPlugins: [],
      dismissQuarantinedPlugin: vi.fn().mockResolvedValue(undefined),
      installCustomPlugin: vi.fn().mockResolvedValue({ ok: true, id: "rocket-launcher" } as never),
      setPluginEnabled: vi.fn().mockResolvedValue(undefined),
      deleteCustomPlugin: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders quarantined plug-in alert banner and invokes dismissQuarantinedPlugin on Clean", () => {
    const dismissSpy = vi.fn().mockResolvedValue(undefined);
    usePluginStore.setState({
      quarantinedPlugins: [
        {
          id: "rogue-plugin",
          errors: ["Invalid manifest: forbidden script injection"],
        } as never,
      ],
      dismissQuarantinedPlugin: dismissSpy,
    });

    renderPanel();
    const banner = screen.getByTestId("quarantined-plugins-banner");
    expect(banner.textContent).toContain("1 invalid plug-in quarantined");
    expect(banner.textContent).toContain("rogue-plugin");

    fireEvent.click(screen.getByRole("button", { name: /^Clean$/i }));
    expect(dismissSpy).toHaveBeenCalledWith("rogue-plugin");
  });

  it("filters marketplace extensions via search, clears search, switches category filters, and toggles collapsible sections", () => {
    const refreshRegistry = vi.fn().mockResolvedValue(undefined);
    const clearError = vi.fn();
    useExtensionsStore.setState({
      refreshRegistry,
      clearError,
      error: "Registry offline",
    });

    renderPanel();

    // Refresh button & dismiss error banner
    fireEvent.click(screen.getByTitle("Refresh Extensions"));
    expect(refreshRegistry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText(/Dismiss/i));
    expect(clearError).toHaveBeenCalledTimes(1);

    // Search + clear search
    const searchInput = screen.getByTestId("marketplace-search-input") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "rust" } });
    expect(screen.getByTestId("extension-card-rust-pack")).toBeTruthy();
    expect(screen.queryByTestId("extension-card-python-pack")).toBeNull();

    fireEvent.click(screen.getByTitle("Clear search"));
    expect(searchInput.value).toBe("");
    expect(screen.getByTestId("extension-card-python-pack")).toBeTruthy();

    // Category filter buttons
    const catButtons = screen.getByTestId("marketplace-category-filters").querySelectorAll("button");
    catButtons.forEach((btn) => fireEvent.click(btn));
    fireEvent.click(catButtons[0]);

    // Toggle collapsible sections
    for (const sec of ["installed", "builtin", "marketplace"]) {
      const toggle = screen.queryByTestId(`section-toggle-${sec}`);
      if (toggle) {
        fireEvent.click(toggle);
        fireEvent.click(toggle);
      }
    }
  });

  it("handles card selection, install/uninstall/cancel/settings, and custom JSON plug-in installation", async () => {
    const openExtensionTab = vi.fn();
    const installExtension = vi.fn().mockResolvedValue(undefined);
    const uninstallExtension = vi.fn().mockResolvedValue(undefined);
    const cancelInstall = vi.fn().mockResolvedValue(undefined);
    const installCustomPlugin = vi.fn().mockResolvedValue({ ok: true, id: "rocket-launcher" });

    useWorkspaceStore.setState({ openExtensionTab });
    useExtensionsStore.setState({
      install: installExtension,
      uninstall: uninstallExtension,
      cancelInstall,
      statuses: {
        "python-pack": { installed: true, buz_installed: true, source: "portable", version: "1.0.0" } as never,
      },
      busyIds: { "rust-pack": true },
      progressById: { "rust-pack": { percent: 45, message: "Downloading..." } as never },
    });
    usePluginStore.setState({ installCustomPlugin });

    renderPanel();

    // Expand Installed section (collapsed by default) to inspect python-pack
    fireEvent.click(screen.getByTestId("section-toggle-installed"));
    const pyCard = screen.getByTestId("extension-card-python-pack");
    fireEvent.click(pyCard);
    fireEvent.keyDown(pyCard, { key: "Enter" });
    expect(openExtensionTab).toHaveBeenCalledWith("python-pack", "Python Pack", false, "details");

    // Open settings & uninstall on installed python-pack
    fireEvent.click(screen.getByTestId("extension-settings-btn-python-pack"));
    expect(openExtensionTab).toHaveBeenCalledWith("python-pack", "Python Pack", true, "settings");

    fireEvent.click(screen.getByTitle("Uninstall"));
    expect(uninstallExtension).toHaveBeenCalledWith("python-pack");

    // Cancel in-progress installation on rust-pack
    fireEvent.click(screen.getByTitle("Cancel installation"));
    expect(cancelInstall).toHaveBeenCalledWith("rust-pack");

    // Custom JSON installer: invalid JSON -> Load UI Sample -> Load Agent Sample -> Submit valid JSON -> Close
    fireEvent.click(screen.getByTestId("open-custom-plugin-installer"));
    const textarea = screen.getByTestId("custom-plugin-json-input") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "{ bad json" } });
    fireEvent.click(screen.getByTestId("install-custom-plugin-submit"));
    expect(screen.getByTestId("custom-plugin-feedback").textContent).toContain("Invalid JSON");

    fireEvent.click(screen.getByTestId("load-sample-agent-plugin-btn"));
    expect(textarea.value.length).toBeGreaterThan(20);

    fireEvent.click(screen.getByTestId("load-sample-plugin-btn"));
    expect(textarea.value).toContain("rocket-launcher");

    fireEvent.click(screen.getByTestId("install-custom-plugin-submit"));
    await waitFor(() => expect(installCustomPlugin).toHaveBeenCalledTimes(1));
  });

  it("installs marketplace theme plugins directly from sidebar via installCustomPlugin and fully uninstalls via deleteCustomPlugin", () => {
    const themeExt = {
      id: "zinc-premium",
      name: "Zinc Premium",
      publisher: "Buz Official",
      description: "Dark graphite zinc theme",
      category: "theme",
      version: "1.0.0",
      is_plugin: true,
      builtin_plugin: false,
      default_enabled: false,
      platforms: {},
    } as never;

    const installCustomPlugin = vi.fn().mockResolvedValue({ ok: true, plugin: themeExt });
    const setPluginEnabled = vi.fn().mockResolvedValue(undefined);
    const deleteCustomPlugin = vi.fn().mockResolvedValue(undefined);

    useExtensionsStore.setState({ extensions: [themeExt] });
    usePluginStore.setState({
      customPlugins: {},
      disabledIds: [],
      enabledOptionalIds: [],
      installCustomPlugin,
      setPluginEnabled,
      deleteCustomPlugin,
    });

    const { rerender } = renderPanel();

    // Clicking Install in Marketplace sidebar must call installCustomPlugin (not setPluginEnabled)
    fireEvent.click(screen.getByTestId("plugin-install-zinc-premium"));
    expect(installCustomPlugin).toHaveBeenCalledWith(themeExt);
    expect(setPluginEnabled).not.toHaveBeenCalled();

    // Simulate installed state in customPlugins and click Uninstall in sidebar
    usePluginStore.setState({
      customPlugins: { "zinc-premium": themeExt },
      disabledIds: [],
      enabledOptionalIds: [],
    });
    rerender(
      <TooltipProvider>
        <ExtensionsPanel />
      </TooltipProvider>
    );

    fireEvent.click(screen.getByTestId("section-toggle-installed"));
    fireEvent.click(screen.getByTestId("plugin-uninstall-zinc-premium"));
    expect(deleteCustomPlugin).toHaveBeenCalledWith("zinc-premium");
    expect(setPluginEnabled).not.toHaveBeenCalled();
  });
});
