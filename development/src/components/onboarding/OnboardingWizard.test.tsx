// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { OnboardingWizard } from "./OnboardingWizard";
import { useOnboardingStore } from "@/store/onboardingStore";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useConfigStore } from "@/store/configStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const PY_EXT = {
  id: "python",
  name: "Python",
  version: "1.0.0",
  publisher: "Buz",
  description: "Python runtime and Pyright",
  category: "language",
  platforms: { "win32-x64": { url: "https://example.com/py.zip", sha256: "abc", size_bytes: 1024 } },
} as never;

const THEME_EXT = {
  id: "catppuccin-mocha",
  name: "Catppuccin Mocha",
  version: "1.0.0",
  publisher: "Buz",
  description: "Soothing pastel theme",
  category: "theme",
  is_plugin: true,
  platforms: {},
} as never;

describe("OnboardingWizard component", () => {
  beforeEach(() => {
    useConfigStore.setState({
      config: { editor: { chat_language: "en" } } as never,
    });
    useExtensionsStore.setState({
      extensions: [PY_EXT, THEME_EXT],
      statuses: {},
      busyIds: {},
      progressById: {},
      install: vi.fn().mockResolvedValue(undefined),
    });
    useOnboardingStore.setState({
      isOpen: false,
      step: 1,
      completed: false,
      completeOnboarding: vi.fn(),
      setStep: vi.fn(),
    });
  });

  it("renders nothing when wizard is closed", () => {
    const { container } = render(<OnboardingWizard />);
    expect(container.firstChild).toBeNull();
  });

  it("supports search filtering, empty state, step navigation (Next/Back/Finish), and Escape completion", () => {
    const completeSpy = vi.fn();
    const setStepSpy = vi.fn();
    useOnboardingStore.setState({
      isOpen: true,
      step: 1,
      completeOnboarding: completeSpy,
      setStep: setStepSpy,
    });

    const { rerender } = render(<OnboardingWizard />);
    expect(screen.getByTestId("onboarding-wizard")).toBeTruthy();
    expect(screen.getByTestId("onboarding-ext-python")).toBeTruthy();
    expect(screen.getByTestId("onboarding-install-python")).toBeTruthy();

    // Search filter -> empty state -> clear
    const search = screen.getByTestId("onboarding-search-input");
    fireEvent.change(search, { target: { value: "zzzz-no-match" } });
    expect(screen.getByTestId("onboarding-empty-state")).toBeTruthy();
    fireEvent.click(screen.getByTestId("onboarding-search-clear"));
    expect(screen.getByTestId("onboarding-ext-python")).toBeTruthy();

    // Step 1 -> Next calls setStep(2)
    fireEvent.click(screen.getByTestId("onboarding-next-btn"));
    expect(setStepSpy).toHaveBeenCalledWith(2);

    // Step 2 renders Back + Finish
    useOnboardingStore.setState({ step: 2 });
    rerender(<OnboardingWizard />);
    fireEvent.click(screen.getByTestId("onboarding-back-btn"));
    expect(setStepSpy).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByTestId("onboarding-finish-btn"));
    expect(completeSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(completeSpy).toHaveBeenCalledTimes(2);
  });
});
