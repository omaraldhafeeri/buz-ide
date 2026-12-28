// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeSettingsSection } from "./ThemeSettingsSection";
import { useThemeStore } from "@/store/themeStore";
import { BUILTIN_THEMES, DEFAULT_THEME_ID } from "@/lib/themeContract";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("ThemeSettingsSection component", () => {
  beforeEach(() => {
    useThemeStore.setState({
      activeThemeId: DEFAULT_THEME_ID,
      customThemes: {},
      setActiveTheme: vi.fn().mockResolvedValue(undefined),
      deleteCustomTheme: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders built-in theme cards and invokes setActiveTheme on selection", () => {
    const selectSpy = vi.fn().mockResolvedValue(undefined);
    useThemeStore.setState({ setActiveTheme: selectSpy });

    render(<ThemeSettingsSection />);
    const secondTheme = BUILTIN_THEMES[1] ?? BUILTIN_THEMES[0];
    const card = screen.getByTestId(`theme-card-${secondTheme.id}`);
    fireEvent.click(card);
    expect(selectSpy).toHaveBeenCalledWith(secondTheme.id);
  });

  it("renders custom theme delete button without triggering selection", () => {
    const selectSpy = vi.fn().mockResolvedValue(undefined);
    const deleteSpy = vi.fn().mockResolvedValue(undefined);
    const customTheme = {
      ...BUILTIN_THEMES[0],
      id: "custom-arctic",
      name: "Custom Arctic",
      builtin: false,
    };
    useThemeStore.setState({
      customThemes: { "custom-arctic": customTheme },
      setActiveTheme: selectSpy,
      deleteCustomTheme: deleteSpy,
    });

    render(<ThemeSettingsSection />);
    fireEvent.click(screen.getByTestId("theme-delete-custom-arctic"));
    expect(deleteSpy).toHaveBeenCalledWith("custom-arctic");
    expect(selectSpy).not.toHaveBeenCalled();
  });
});
