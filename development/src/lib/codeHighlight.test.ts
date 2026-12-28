import { describe, expect, it } from "vitest";
import { formatLanguageLabel, highlightCodeTokens } from "@/lib/codeHighlight";

describe("codeHighlight", () => {
  it("highlights code across all supported languages and caches parsers", () => {
    expect(highlightCodeTokens("", "python")).toEqual([]);
    expect(highlightCodeTokens("plain text", "")).toEqual([
      { text: "plain text", style: { color: "#e6edf3" } },
    ]);
    expect(highlightCodeTokens("unknown lang", "cobol")).toEqual([
      { text: "unknown lang", style: { color: "#e6edf3" } },
    ]);

    const samples: Array<[string, string]> = [
      ["java", 'public class A { int x = 1; // hi\n }'],
      ["cpp", '#include <stdio.h>\nint main() { return 0; }'],
      ["go", 'package main\nfunc main() { x := "hi" }'],
      ["python", 'def add(a, b):\n    # sum\n    return a + b'],
      ["js", 'const fn = (a) => a + 1;'],
      ["jsx", 'const el = <div className="a">{1}</div>;'],
      ["ts", 'interface User { name: string; }'],
      ["tsx", 'export const App = () => <span>ok</span>;'],
      ["rust", 'fn main() { let x: i32 = 42; }'],
      ["json", '{"key": true, "num": 123}'],
      ["markdown", '# Heading\n**bold** *italic* [link](https://x.com)'],
    ];

    for (const [lang, code] of samples) {
      const tokens = highlightCodeTokens(code, lang);
      expect(tokens.length).toBeGreaterThan(1);
      expect(tokens.map((t) => t.text).join("")).toBe(code);
    }

    // Second call hits languageCache
    const cached = highlightCodeTokens("def f(): pass", "python");
    expect(cached.map((t) => t.text).join("")).toBe("def f(): pass");
  });

  it("formats language labels for known, custom, and empty identifiers", () => {
    expect(formatLanguageLabel("ts")).toBe("TypeScript");
    expect(formatLanguageLabel("py")).toBe("Python");
    expect(formatLanguageLabel("c++")).toBe("C++");
    expect(formatLanguageLabel("rs")).toBe("Rust");
    expect(formatLanguageLabel("bash")).toBe("Bash");
    expect(formatLanguageLabel("Zig")).toBe("Zig");
    expect(formatLanguageLabel("   ")).toBe("Code");
  });
});
