// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ExtensionSettingsView } from "./ExtensionSettingsView";
import { useExtensionsStore } from "@/store/extensionsStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const SAMPLE_EXT = {
  id: "rust-pack",
  name: "Rust Pack",
  version: "1.0.0",
  publisher: "Buz",
  category: "language",
  description: "Rust tools",
  platforms: {},
  contributes: {
    configuration: {
      title: "Rust Pack Settings",
      properties: {
        "rust.maxThreads": {
          type: "number",
          title: "Max Threads",
          description: "Worker thread cap",
          default: 4,
          minimum: 1,
          maximum: 32,
        },
        "rust.formatOnSave": {
          type: "boolean",
          title: "Format On Save",
          description: "Run rustfmt automatically",
          default: true,
        },
        "rust.channel": {
          type: "enum",
          title: "Toolchain Channel",
          description: "Rustup release channel",
          default: "stable",
          enum: ["stable", "beta", "nightly"],
        },
      },
    },
  },
} as never;

describe("ExtensionSettingsView component", () => {
  beforeEach(() => {
    useExtensionsStore.setState({
      settingsById: {},
      updateExtensionSetting: vi.fn().mockResolvedValue({ ok: true }),
      resetExtensionSetting: vi.fn().mockResolvedValue(undefined),
      resetAllExtensionSettings: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders schema-defined settings and validates numeric bounds before committing", () => {
    const updateSpy = vi.fn().mockResolvedValue({ ok: true });
    useExtensionsStore.setState({ updateExtensionSetting: updateSpy });

    render(<ExtensionSettingsView ext={SAMPLE_EXT} />);
    expect(screen.getByTestId("ext-setting-row-rust.maxThreads")).toBeTruthy();
    expect(screen.getByTestId("ext-setting-row-rust.formatOnSave")).toBeTruthy();
    expect(screen.getByTestId("ext-setting-row-rust.channel")).toBeTruthy();

    const numInput = screen.getByDisplayValue("4");
    fireEvent.change(numInput, { target: { value: "99" } });
    fireEvent.blur(numInput);
    expect(updateSpy).not.toHaveBeenCalled();

    fireEvent.change(numInput, { target: { value: "8" } });
    fireEvent.blur(numInput);
    expect(updateSpy).toHaveBeenCalledWith(SAMPLE_EXT, "rust.maxThreads", 8);
  });

  it("supports boolean toggles, search filtering, and Reset All when modified", () => {
    const updateSpy = vi.fn().mockResolvedValue({ ok: true });
    const resetAllSpy = vi.fn().mockResolvedValue(undefined);
    useExtensionsStore.setState({
      settingsById: { "rust-pack": { "rust.maxThreads": 8 } },
      updateExtensionSetting: updateSpy,
      resetAllExtensionSettings: resetAllSpy,
    });

    render(<ExtensionSettingsView ext={SAMPLE_EXT} />);

    // Toggle boolean switch
    fireEvent.click(screen.getByTestId("ext-setting-input-rust.formatOnSave"));
    expect(updateSpy).toHaveBeenCalledWith(SAMPLE_EXT, "rust.formatOnSave", false);

    // Search filters visible rows
    const search = screen.getByTestId("ext-settings-search");
    fireEvent.change(search, { target: { value: "channel" } });
    expect(screen.getByTestId("ext-setting-row-rust.channel")).toBeTruthy();
    expect(screen.queryByTestId("ext-setting-row-rust.maxThreads")).toBeNull();
    fireEvent.change(search, { target: { value: "" } });

    // Reset All is enabled because settingsById has an override
    fireEvent.click(screen.getByTestId("ext-settings-reset-all"));
    expect(resetAllSpy).toHaveBeenCalledWith("rust-pack");
  });
});
