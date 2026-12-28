// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ExtensionDetailsTab } from "./ExtensionDetailsTab";
import { useExtensionsStore } from "@/store/extensionsStore";
import { usePluginStore } from "@/store/pluginStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const SAMPLE_EXT = {
  id: "python-pack",
  name: "Python Pack",
  version: "1.2.0",
  publisher: "Buz Official",
  description: "Isolated Python 3 runtime and Pyright LSP",
  category: "language",
  homepage: "https://buz.dev/extensions/python",
  platforms: {
    "win32-x64": {
      url: "https://example.com/py.zip",
      sha256: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      size_bytes: 1024,
    },
  },
  run_commands: { ".py": "python {file}" },
} as never;

const SAMPLE_PLUGIN = {
  id: "security-audit-plugin",
  name: "Security Audit",
  version: "2.0.0",
  publisher: "Community",
  description: "Audits code for common vulnerabilities",
  category: "plugin",
  is_plugin: true,
  platforms: {},
  contributes: {
    commands: [{ id: "audit.run", title: "Run Audit", action: "buz.notify", payload: "ok" }],
  },
} as never;

describe("ExtensionDetailsTab component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ setExtensionTabSection: vi.fn() });
    usePluginStore.setState({
      customPlugins: { "security-audit-plugin": SAMPLE_PLUGIN },
      disabledIds: [],
      enabledOptionalIds: [],
    });
    useExtensionsStore.setState({
      extensions: [SAMPLE_EXT, SAMPLE_PLUGIN],
      statuses: {},
      settingsById: {},
      busyIds: {},
      progressById: {},
      install: vi.fn().mockResolvedValue(undefined),
      cancelInstall: vi.fn().mockResolvedValue(undefined),
      uninstall: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders fallback notice when extension ID is not found in registry", () => {
    render(<ExtensionDetailsTab extensionId="unknown-ext" />);
    expect(screen.getByText(/not loaded in the current registry/i)).toBeTruthy();
  });

  it("renders extension metadata, version, and triggers install action", () => {
    const installSpy = vi.fn().mockResolvedValue(undefined);
    useExtensionsStore.setState({ install: installSpy });

    render(<ExtensionDetailsTab extensionId="python-pack" />);
    expect(screen.getByTestId("extension-details-tab")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Python Pack" })).toBeTruthy();
    expect(screen.getByText("v1.2.0")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Install$/i }));
    expect(installSpy).toHaveBeenCalledWith(SAMPLE_EXT);
  });

  it("shows progress bar while installing and exposes Settings subtab when installed", () => {
    useExtensionsStore.setState({
      busyIds: { "python-pack": true },
      progressById: {
        "python-pack": {
          id: "python-pack",
          stage: "downloading",
          percent: 62,
          downloaded_bytes: 620,
          total_bytes: 1000,
          message: "Downloading archive",
        } as never,
      },
    });

    const { rerender } = render(<ExtensionDetailsTab extensionId="python-pack" />);
    expect(screen.getByTestId("extension-details-progress")).toBeTruthy();

    useExtensionsStore.setState({
      busyIds: {},
      progressById: {},
      statuses: {
        "python-pack": {
          id: "python-pack",
          installed: true,
          install_mode: "managed",
          version: "1.2.0",
        } as never,
      },
    });
    rerender(<ExtensionDetailsTab extensionId="python-pack" />);

    fireEvent.click(screen.getByTestId("extension-details-settings-btn"));
    expect(screen.getByTestId("extension-settings-view")).toBeTruthy();
  });

  it("renders plugin security subtab and enable/disable toggle for plugins", () => {
    render(<ExtensionDetailsTab extensionId="security-audit-plugin" />);
    expect(screen.getByTestId("extension-details-plugin-toggle-security-audit-plugin")).toBeTruthy();

    fireEvent.click(screen.getByTestId("extension-subtab-security"));
    expect(screen.getByTestId("plugin-security-view")).toBeTruthy();
  });

  it("renders live Buz IDE theme preview right below overview for theme extensions", () => {
    const themeExt = {
      id: "catppuccin-mocha",
      name: "Catppuccin Mocha",
      version: "1.0.0",
      publisher: "Buz IDE Official",
      description: "Soothing pastel dark theme",
      category: "theme",
      is_plugin: true,
      default_enabled: false,
      platforms: {},
      contributes: {
        themes: [
          {
            schemaVersion: "1.0",
            id: "catppuccin-mocha",
            name: "Catppuccin Mocha",
            appearance: "dark",
            colors: {
              background: "#1e1e2e",
              foreground: "#cdd6f4",
              card: "#181825",
              cardForeground: "#cdd6f4",
              popover: "#181825",
              popoverForeground: "#cdd6f4",
              primary: "#cba6f7",
              primaryForeground: "#11111b",
              secondary: "#313244",
              secondaryForeground: "#cdd6f4",
              muted: "#313244",
              mutedForeground: "#a6adc8",
              accent: "#45475a",
              accentForeground: "#cdd6f4",
              destructive: "#f38ba8",
              destructiveForeground: "#11111b",
              border: "#313244",
              input: "#313244",
              ring: "#cba6f7",
              scrollbarThumb: "#45475a",
              scrollbarThumbHover: "#585b70",
              editorBg: "#1e1e2e",
              editorFg: "#cdd6f4",
              editorGutterBg: "#181825",
              editorGutterFg: "#6c7086",
              editorActiveLine: "#2a2b3d",
              editorSelection: "#45475a",
              editorCursor: "#f5e0dc",
            },
            syntax: {
              comment: "#6c7086",
              keyword: "#cba6f7",
              operator: "#89dceb",
              function: "#89b4fa",
              string: "#a6e3a1",
              number: "#fab387",
              property: "#b4befe",
              type: "#f9e2af",
              variable: "#cdd6f4",
              punctuation: "#9399b2",
              tag: "#f38ba8",
              inserted: "#a6e3a1",
              deleted: "#f38ba8",
              invalid: "#f38ba8",
            },
            terminal: {
              background: "#181825",
              foreground: "#cdd6f4",
              cursor: "#f5e0dc",
              selectionBackground: "#45475a",
            },
          },
        ],
      },
    } as never;
    useExtensionsStore.setState({ extensions: [themeExt] });
    render(<ExtensionDetailsTab extensionId="catppuccin-mocha" />);
    expect(screen.getByTestId("theme-ide-preview-catppuccin-mocha")).toBeTruthy();
    expect(screen.getByText(/Buz IDE Live Preview/i)).toBeTruthy();
  });

  it("fully uninstalls optional marketplace plugins via deleteCustomPlugin from details tab without duplicate Remove button", () => {
    const deleteCustomPlugin = vi.fn().mockResolvedValue(undefined);
    const setPluginEnabled = vi.fn().mockResolvedValue(undefined);
    const installedTheme = {
      id: "zinc-premium",
      name: "Zinc Premium",
      version: "1.0.0",
      publisher: "Buz Official",
      description: "Dark graphite theme",
      category: "theme",
      is_plugin: true,
      builtin_plugin: false,
      default_enabled: false,
      platforms: {},
    } as never;

    useExtensionsStore.setState({ extensions: [installedTheme] });
    usePluginStore.setState({
      customPlugins: { "zinc-premium": installedTheme },
      disabledIds: [],
      enabledOptionalIds: [],
      deleteCustomPlugin,
      setPluginEnabled,
    });

    render(<ExtensionDetailsTab extensionId="zinc-premium" />);
    const uninstallBtn = screen.getByTestId("extension-details-plugin-toggle-zinc-premium");
    expect(uninstallBtn.textContent).toContain("Uninstall");
    expect(screen.queryByRole("button", { name: /^Remove$/i })).toBeNull();

    fireEvent.click(uninstallBtn);
    expect(deleteCustomPlugin).toHaveBeenCalledWith("zinc-premium");
    expect(setPluginEnabled).not.toHaveBeenCalled();
  });
});
