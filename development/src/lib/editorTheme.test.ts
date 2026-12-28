// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { createBuzEditorTheme, githubDarkHighlightStyle } from "@/lib/editorTheme";

describe("editorTheme", () => {
  it("builds a valid CodeMirror theme extension with custom font size and family", () => {
    expect(githubDarkHighlightStyle).toBeDefined();
    const ext = createBuzEditorTheme(15, "Fira Code");
    expect(Array.isArray(ext)).toBe(true);
    expect(ext).toHaveLength(2);

    const state = EditorState.create({
      doc: "const x = 42;",
      extensions: [ext],
    });
    expect(state.doc.toString()).toBe("const x = 42;");
  });
});
