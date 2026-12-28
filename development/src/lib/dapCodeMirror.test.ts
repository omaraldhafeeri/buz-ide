// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  createDapCodeMirrorExtensions,
  setDapEditorStateEffect,
} from "@/lib/dapCodeMirror";

describe("dapCodeMirror", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("mounts DAP gutter, renders normal/conditional/logpoint/active markers and inline variable decorations", () => {
    const onToggleLine = vi.fn();
    const parent = document.createElement("div");
    document.body.appendChild(parent);

    const view = new EditorView({
      state: EditorState.create({
        doc: [
          "// header comment",
          "const count = 42;",
          "const label = 'very_long_string_that_exceeds_twenty_eight_chars';",
          "const total = count + 1;",
          "console.log(total, label);",
        ].join("\n"),
        extensions: [createDapCodeMirrorExtensions(onToggleLine)],
      }),
      parent,
    });

    // Dispatch DAP state with normal, conditional, logpoint breakpoints + active paused line + inline variables
    view.dispatch({
      effects: setDapEditorStateEffect.of({
        breakpoints: [
          { line: 2, kind: "normal" },
          { line: 3, kind: "conditional", tooltip: "count > 10" },
          { line: 4, kind: "logpoint", tooltip: "total={total}" },
        ],
        activeExecutionLine: 4,
        inlineVariables: [
          { name: "count", value: "42", varType: "number", variablesReference: 0 },
          {
            name: "label",
            value: "very_long_string_that_exceeds_twenty_eight_chars",
            varType: "string",
            variablesReference: 0,
          },
          { name: "total", value: "43", varType: "number", variablesReference: 0 },
        ],
        sessionId: "sess-1",
        frameId: 1,
      }),
    });

    // Active line decoration and inline variable widgets are rendered in DOM
    expect(parent.querySelector(".cm-dap-active-line")).not.toBeNull();
    const inlineVals = Array.from(parent.querySelectorAll(".cm-dap-inline-val")).map(
      (el) => el.textContent
    );
    expect(inlineVals.some((t) => t?.includes("count = 42"))).toBe(true);
    expect(inlineVals.some((t) => t?.includes("…"))).toBe(true);

    // Move active execution line to a line without breakpoint to render ActiveExecutionMarker (▶)
    view.dispatch({
      effects: setDapEditorStateEffect.of({
        breakpoints: [{ line: 2, kind: "normal" }],
        activeExecutionLine: 5,
        inlineVariables: [],
        sessionId: "sess-1",
        frameId: 1,
      }),
    });
    expect(parent.querySelector(".buz-dap-exec-arrow")).not.toBeNull();

    // Clear active execution line -> decorations become empty
    view.dispatch({
      effects: setDapEditorStateEffect.of({
        breakpoints: [],
        activeExecutionLine: null,
        inlineVariables: [],
        sessionId: null,
        frameId: null,
      }),
    });
    expect(parent.querySelector(".cm-dap-active-line")).toBeNull();

    view.destroy();
    parent.remove();
  });
});
