// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILTIN_THEMES,
  BUZ_DARK_ZINC_THEME,
  BuzThemeManifest,
  DEFAULT_THEME_ID,
} from "@/lib/themeContract";
import * as themeContract from "@/lib/themeContract";
import * as configLib from "@/lib/config";
import { clearBrowserThemeCache, useThemeStore } from "@/store/themeStore";

function makeCustomTheme(id = "my-ocean", name = "My Ocean"): BuzThemeManifest {
  return {
    ...BUZ_DARK_ZINC_THEME,
    id,
    name,
    builtin: false,
  };
}

describe("themeStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearBrowserThemeCache();
    vi.spyOn(configLib, "isTauriRuntime").mockReturnValue(false);
    vi.spyOn(themeContract, "applyThemeToDomAtomic").mockReturnValue({ ok: true });
    useThemeStore.setState({
      activeThemeId: DEFAULT_THEME_ID,
      activeTheme: BUZ_DARK_ZINC_THEME,
      customThemes: {},
      pluginThemes: {},
      loaded: false,
      lastError: null,
    });
  });

  it("initializes themes from browser storage and falls back cleanly on DOM apply failure", async () => {
    await useThemeStore.getState().initThemes();
    expect(useThemeStore.getState().loaded).toBe(true);
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);

    // DOM apply failure reverts to default with lastError
    vi.spyOn(themeContract, "applyThemeToDomAtomic")
      .mockReturnValueOnce({ ok: false, error: "css var error" })
      .mockReturnValueOnce({ ok: true });
    await useThemeStore.getState().initThemes();
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);
    expect(useThemeStore.getState().lastError).toBe("css var error");
  });

  it("installs, activates, lists, persists, and deletes custom themes", async () => {
    const custom = makeCustomTheme("ocean-dark", "Ocean Dark");
    const res = await useThemeStore.getState().installCustomTheme(custom, true);
    expect(res.ok).toBe(true);
    expect(useThemeStore.getState().activeThemeId).toBe("ocean-dark");
    expect(useThemeStore.getState().customThemes["ocean-dark"]).toBeDefined();

    // Reloading via initThemes restores saved custom theme
    useThemeStore.setState({ loaded: false, customThemes: {}, activeThemeId: DEFAULT_THEME_ID });
    await useThemeStore.getState().initThemes();
    expect(useThemeStore.getState().activeThemeId).toBe("ocean-dark");
    expect(useThemeStore.getState().customThemes["ocean-dark"]).toBeDefined();

    // getAllThemes includes builtins + sorted extra themes
    const all = useThemeStore.getState().getAllThemes();
    expect(all.length).toBe(BUILTIN_THEMES.length + 1);
    expect(all.some((t) => t.id === "ocean-dark")).toBe(true);

    // Delete active custom theme falls back to default
    await useThemeStore.getState().deleteCustomTheme("ocean-dark");
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);
    expect(useThemeStore.getState().customThemes["ocean-dark"]).toBeUndefined();

    // Deleting missing custom theme is a no-op
    await useThemeStore.getState().deleteCustomTheme("non-existent");
  });

  it("rejects invalid manifests, built-in ID overwrites, and rolls back on DOM apply error", async () => {
    const invalid = await useThemeStore.getState().installCustomTheme({ bad: true });
    expect(invalid.ok).toBe(false);
    expect(useThemeStore.getState().lastError).toBeTruthy();

    const builtinOverwrite = await useThemeStore
      .getState()
      .installCustomTheme({ ...BUZ_DARK_ZINC_THEME, id: DEFAULT_THEME_ID });
    expect(builtinOverwrite.ok).toBe(false);
    expect(builtinOverwrite.errors?.[0]).toContain("Cannot overwrite built-in");

    const custom = makeCustomTheme("broken-dom", "Broken DOM");
    vi.spyOn(themeContract, "applyThemeToDomAtomic")
      .mockReturnValueOnce({ ok: false, error: "apply failed" })
      .mockReturnValueOnce({ ok: true });
    const domFail = await useThemeStore.getState().installCustomTheme(custom, true);
    expect(domFail.ok).toBe(false);
    expect(domFail.errors?.[0]).toBe("apply failed");
  });

  it("syncs plugin themes and falls back to default if active plugin theme is removed", async () => {
    const plug = makeCustomTheme("plugin-nord", "Plugin Nord");
    useThemeStore.getState().syncPluginThemes([plug, BUZ_DARK_ZINC_THEME]);
    expect(useThemeStore.getState().pluginThemes["plugin-nord"]).toBeDefined();
    expect(useThemeStore.getState().pluginThemes[DEFAULT_THEME_ID]).toBeUndefined();

    const ok = await useThemeStore.getState().setActiveTheme("plugin-nord");
    expect(ok).toBe(true);
    expect(useThemeStore.getState().activeThemeId).toBe("plugin-nord");

    // Removing plugin theme reverts active theme to default
    useThemeStore.getState().syncPluginThemes([]);
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);
  });

  it("handles setActiveTheme missing/apply failure, resetToDefaultTheme, and clearError", async () => {
    expect(await useThemeStore.getState().setActiveTheme("missing-id")).toBe(false);
    expect(useThemeStore.getState().lastError).toContain("missing-id");

    useThemeStore.getState().clearError();
    expect(useThemeStore.getState().lastError).toBeNull();

    vi.spyOn(themeContract, "applyThemeToDomAtomic")
      .mockReturnValueOnce({ ok: false, error: "dom fail" })
      .mockReturnValueOnce({ ok: true });
    expect(await useThemeStore.getState().setActiveTheme(DEFAULT_THEME_ID)).toBe(false);
    expect(useThemeStore.getState().lastError).toBe("dom fail");

    await useThemeStore.getState().resetToDefaultTheme();
    expect(useThemeStore.getState().activeThemeId).toBe(DEFAULT_THEME_ID);
  });
});
