// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LanguagePromptBanner } from "./LanguagePromptBanner";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const RUST_EXT = {
  id: "rust-pack",
  name: "Rust Pack",
  subtitle: "Cargo + rust-analyzer",
  run_commands: { ".rs": "cargo run" },
  category: "language",
} as never;

describe("LanguagePromptBanner component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ openExtensionTab: vi.fn() });
    useExtensionsStore.setState({
      extensions: [RUST_EXT],
      statuses: {},
      busyIds: {},
      progressById: {},
      dismissedRecommendations: {},
      hasLoadedOnce: true,
      refreshRegistry: vi.fn().mockResolvedValue(undefined),
      install: vi.fn().mockResolvedValue(undefined),
      cancelInstall: vi.fn().mockResolvedValue(undefined),
      dismissRecommendation: vi.fn(),
    });
  });

  it("prompts to install missing language pack for .rs file and triggers install/dismiss", () => {
    const installSpy = vi.fn().mockResolvedValue(undefined);
    const dismissSpy = vi.fn();
    useExtensionsStore.setState({ install: installSpy, dismissRecommendation: dismissSpy });

    render(<LanguagePromptBanner filePath="/workspace/main.rs" />);
    const banner = screen.getByTestId("language-prompt-banner");
    expect(banner.textContent).toContain("Rust Pack");
    expect(banner.textContent).toContain(".rs");

    fireEvent.click(screen.getByRole("button", { name: /Install Rust Pack/i }));
    expect(installSpy).toHaveBeenCalledWith(RUST_EXT);

    fireEvent.click(screen.getByTitle("Dismiss suggestion"));
    expect(dismissSpy).toHaveBeenCalledWith("rust-pack");
  });

  it("hides banner when recommendation is dismissed or file extension has no missing pack", () => {
    useExtensionsStore.setState({ dismissedRecommendations: { "rust-pack": true } });
    const { container, rerender } = render(<LanguagePromptBanner filePath="/workspace/main.rs" />);
    expect(container.firstChild).toBeNull();

    useExtensionsStore.setState({ dismissedRecommendations: {} });
    rerender(<LanguagePromptBanner filePath="/workspace/notes.txt" />);
    expect(container.firstChild).toBeNull();
  });
});
