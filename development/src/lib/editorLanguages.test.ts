import { describe, expect, it } from "vitest";
import { detectLanguage, extractSurroundingSnippet } from "@/lib/editorLanguages";

describe("editorLanguages", () => {
  it("detects core supported programming languages accurately", () => {
    expect(detectLanguage("main.py").label).toBe("Python");
    expect(detectLanguage("lib.rs").label).toBe("Rust");
    expect(detectLanguage("App.tsx").label).toBe("TSX");
    expect(detectLanguage("server.go").label).toBe("Go");
    expect(detectLanguage("Main.java").label).toBe("Java");
    expect(detectLanguage("kernel.cpp").label).toBe("C++");
    expect(detectLanguage("config.json").label).toBe("JSON");
    expect(detectLanguage("PLAN.md").label).toBe("Markdown");
    expect(detectLanguage("notes.unknown").label).toBe("Plain Text");
  });

  it("extracts numbered surrounding lines safely within bounds", () => {
    const content = Array.from({ length: 30 }, (_, i) => `line_${i + 1}`).join("\n");
    const snippet = extractSurroundingSnippet(content, 15, 2);
    expect(snippet).toContain("13 | line_13");
    expect(snippet).toContain("15 | line_15");
    expect(snippet).toContain("17 | line_17");
    expect(snippet).not.toContain("12 | line_12");
    expect(snippet).not.toContain("18 | line_18");
  });
});
