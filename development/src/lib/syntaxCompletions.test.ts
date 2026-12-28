import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { CompletionContext } from "@codemirror/autocomplete";
import { createSyntaxCompletionExtensions } from "./syntaxCompletions";

function runCompletion(fileName: string, doc: string, pos = doc.length) {
  const state = EditorState.create({
    doc,
    extensions: createSyntaxCompletionExtensions(fileName),
  });
  const sources = state.languageDataAt<
    (ctx: CompletionContext) => { from: number; options: Array<{ label: string }> } | null
  >("autocomplete", pos);
  const ctx = new CompletionContext(state, pos, false);
  for (const src of sources) {
    const res = src(ctx);
    if (res) return res;
  }
  return null;
}

describe("syntaxCompletions language-aware word matching", () => {
  it("matches full hyphenated CSS property names like background-c", () => {
    const res = runCompletion("styles.css", "body { background-c");
    expect(res).not.toBeNull();
    expect(res!.from).toBe("body { ".length);
    expect(res!.options.some((o) => o.label === "background-color")).toBe(true);
  });

  it("matches C++ namespace prefix std::v and #include cleanly", () => {
    const res1 = runCompletion("main.cpp", "std::v");
    expect(res1).not.toBeNull();
    expect(res1!.from).toBe(0);
    expect(res1!.options.some((o) => o.label === "std::vector")).toBe(true);

    const res2 = runCompletion("main.cpp", "#inc");
    expect(res2).not.toBeNull();
    expect(res2!.from).toBe(0);
    expect(res2!.options.some((o) => o.label === "#include")).toBe(true);
  });

  it("matches Rust macros including trailing !", () => {
    const res = runCompletion("main.rs", "println!");
    expect(res).not.toBeNull();
    expect(res!.from).toBe(0);
    expect(res!.options.some((o) => o.label === "println!")).toBe(true);
  });

  it("extracts local document identifiers for autocomplete", () => {
    const res = runCompletion("app.py", "my_custom_helper = 1\nmy_cus");
    expect(res).not.toBeNull();
    expect(res!.options.some((o) => o.label === "my_custom_helper")).toBe(true);
  });
});
