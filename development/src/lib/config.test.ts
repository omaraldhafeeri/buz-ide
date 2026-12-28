import { describe, expect, it, beforeEach } from "vitest";
import {
  FALLBACK_CONFIG,
  normalizeConfig,
  saveAppConfig,
  loadAppConfig,
  validateConfig,
  resetPreviewConfigCache,
} from "./config";

describe("Buz IDE Config & Settings Persistence", () => {
  beforeEach(() => {
    resetPreviewConfigCache();
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.clear();
    }
  });

  it("normalizes partial configs with editor and extension defaults", () => {
    const normalized = normalizeConfig({
      editor: {
        auto_save_background: false,
        auto_save_interval_minutes: 2,
        todo_titles_language: "ar",
        chat_language: "ar",
        font_size: 16,
        word_wrap: false,
        tab_size: 4,
        show_line_numbers: false,
      },
    });
    expect(normalized.editor.font_size).toBe(16);
    expect(normalized.editor.tab_size).toBe(4);
    expect(normalized.editor.word_wrap).toBe(false);
    expect(normalized.editor.show_line_numbers).toBe(false);
    expect(normalized.llm.provider).toBe("ollama");
    expect(normalized.extensions.trusted_hosts).toContain("go.dev");
  });

  it("validates bounds on temperature, font_size, and tab_size", () => {
    const valid = normalizeConfig(FALLBACK_CONFIG);
    expect(validateConfig(valid)).toBeNull();

    const badFont = normalizeConfig(FALLBACK_CONFIG);
    badFont.editor.font_size = 40;
    expect(validateConfig(badFont)).toMatch(/font size/i);

    const badTab = normalizeConfig(FALLBACK_CONFIG);
    badTab.editor.tab_size = 1;
    expect(validateConfig(badTab)).toMatch(/tab size/i);

    const badTemp = normalizeConfig(FALLBACK_CONFIG);
    badTemp.llm.temperature = 2.5;
    expect(validateConfig(badTemp)).toMatch(/temperature/i);
  });

  it("persists and reloads config in browser preview mode", async () => {
    const next = normalizeConfig(FALLBACK_CONFIG);
    next.editor.font_size = 18;
    next.editor.tab_size = 4;
    next.llm.model = "deepseek-coder-v2:16b";

    const saved = await saveAppConfig(next);
    expect(saved.config.editor.font_size).toBe(18);
    expect(saved.config.llm.model).toBe("deepseek-coder-v2:16b");

    const loaded = await loadAppConfig();
    expect(loaded.config.editor.font_size).toBe(18);
    expect(loaded.config.editor.tab_size).toBe(4);
    expect(loaded.config.llm.model).toBe("deepseek-coder-v2:16b");
  });
});
