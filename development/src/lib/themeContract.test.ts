import { describe, expect, it } from "vitest";
import {
  BUILTIN_THEMES,
  BUZ_LIGHT_ZINC_THEME,
  BUZ_DARK_ZINC_THEME,
  computeHslContrastRatio,
  hexToHslTriplet,
  hslTripletToHex,
  themeManifestToCssVars,
  validateThemeManifest,
} from "./themeContract";
import { clearBrowserThemeCache, useThemeStore } from "@/store/themeStore";

describe("Buz Theme Contract v1.0", () => {
  it("validates both built-in zinc themes with WCAG AA+ contrast", () => {
    expect(BUILTIN_THEMES.length).toBe(2);
    for (const theme of BUILTIN_THEMES) {
      const res = validateThemeManifest(theme);
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.contrastRatio).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("normalizes #RRGGBB hex colors into valid HSL triplets and back", () => {
    const hsl = hexToHslTriplet("#09090b");
    expect(hsl).toBeTruthy();
    expect(hslTripletToHex(hsl!)).toBe("#09090b");
    expect(computeHslContrastRatio("0 0% 100%", "240 10% 3.9%")).toBeGreaterThan(15);
  });

  it("rejects low-contrast themes that would make the IDE unreadable", () => {
    const res = validateThemeManifest({
      schemaVersion: "1.0",
      id: "broken-low-contrast",
      name: "Broken Low Contrast",
      appearance: "dark",
      colors: {
        background: "#111111",
        foreground: "#222222",
        primary: "#333333",
        secondary: "#222222",
        muted: "#222222",
        border: "#222222",
      },
    });
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.errors.some((e) => e.includes("WCAG AA"))).toBe(true);
    }
  });

  it("rejects path-traversal IDs and invalid radius values", () => {
    const res = validateThemeManifest({
      schemaVersion: "1.0",
      id: "../evil-theme",
      name: "Evil",
      appearance: "dark",
      colors: {
        background: "#09090b",
        foreground: "#fafafa",
        primary: "#fafafa",
        secondary: "#27272a",
        muted: "#27272a",
        border: "#27272a",
      },
      layout: { radius: "calc(100vw)" },
    });
    expect(res.valid).toBe(false);
    if (!res.valid) {
      expect(res.errors.some((e) => e.includes("id"))).toBe(true);
      expect(res.errors.some((e) => e.includes("layout.radius"))).toBe(true);
    }
  });

  it("maps all semantic UI, editor, and syntax CSS variables cleanly", () => {
    const vars = themeManifestToCssVars(BUZ_LIGHT_ZINC_THEME);
    expect(vars["--background"]).toBe("0 0% 100%");
    expect(vars["--foreground"]).toBe("240 10% 3.9%");
    expect(vars["--buz-editor-bg"]).toBe("0 0% 100%");
    expect(vars["--buz-syn-keyword"]).toBe("#cf222e");
    expect(vars["--radius"]).toBe("0.5rem");
  });

  it("persists active theme, installs custom hex theme, and falls back on delete", async () => {
    clearBrowserThemeCache();
    useThemeStore.setState({
      activeThemeId: BUZ_DARK_ZINC_THEME.id,
      activeTheme: BUZ_DARK_ZINC_THEME,
      customThemes: {},
      loaded: false,
      lastError: null,
    });

    await useThemeStore.getState().initThemes();
    expect(useThemeStore.getState().activeThemeId).toBe("buz-dark-zinc");

    const switched = await useThemeStore.getState().setActiveTheme("buz-light-zinc");
    expect(switched).toBe(true);
    expect(useThemeStore.getState().activeTheme.appearance).toBe("light");

    const installed = await useThemeStore.getState().installCustomTheme(
      {
        schemaVersion: "1.0",
        id: "cyber-teal",
        name: "Cyber Teal",
        appearance: "dark",
        colors: {
          background: "#071318",
          foreground: "#e6f7ff",
          primary: "#14b8a6",
          secondary: "#0f2933",
          muted: "#0f2933",
          border: "#164e63",
        },
        layout: { radius: "0.375rem" },
      },
      true
    );
    expect(installed.ok).toBe(true);
    expect(useThemeStore.getState().activeThemeId).toBe("cyber-teal");

    await useThemeStore.getState().deleteCustomTheme("cyber-teal");
    expect(useThemeStore.getState().activeThemeId).toBe("buz-dark-zinc");
  });
});
