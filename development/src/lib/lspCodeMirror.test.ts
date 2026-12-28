// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { CompletionContext } from "@codemirror/autocomplete";
import * as lspLib from "@/lib/lsp";
import {
  createLspExtensions,
  lspPosToOffset,
  mapLspDiagnosticsToCodeMirror,
  offsetToLspPos,
} from "@/lib/lspCodeMirror";

describe("lspCodeMirror", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("converts between CodeMirror offsets and 0-based LSP positions with clamping", () => {
    const doc = Text.of(["const a = 1;", "console.log(a);"]);
    expect(offsetToLspPos(doc, 0)).toEqual({ line: 0, character: 0 });
    expect(offsetToLspPos(doc, 15)).toEqual({ line: 1, character: 2 });
    expect(offsetToLspPos(doc, -5)).toEqual({ line: 0, character: 0 });
    expect(offsetToLspPos(doc, 999)).toEqual({ line: 1, character: 15 });

    expect(lspPosToOffset(doc, 0, 6)).toBe(6);
    expect(lspPosToOffset(doc, 1, 2)).toBe(15);
    expect(lspPosToOffset(doc, 99, 99)).toBe(doc.length);
  });

  it("maps LSP diagnostics to CodeMirror lint Diagnostics across severities", () => {
    const doc = Text.of(["let x = 1;", "let y = 2;"]);
    const mapped = mapLspDiagnosticsToCodeMirror(doc, [
      {
        startLine: 0,
        startCharacter: 4,
        endLine: 0,
        endCharacter: 5,
        severity: "error",
        message: "Unused x",
        source: "tsc",
        code: "6133",
      },
      {
        startLine: 1,
        startCharacter: 4,
        endLine: 1,
        endCharacter: 4,
        severity: "warning",
        message: "Zero-width warning",
      },
      {
        startLine: 1,
        startCharacter: 0,
        endLine: 1,
        endCharacter: 3,
        severity: "hint",
        message: "Info hint",
      },
    ]);

    expect(mapped).toHaveLength(3);
    expect(mapped[0]).toMatchObject({ from: 4, to: 5, severity: "error", source: "tsc 6133" });
    expect(mapped[1].to).toBeGreaterThan(mapped[1].from);
    expect(mapped[1].severity).toBe("warning");
    expect(mapped[2].severity).toBe("info");
  });

  it("mounts LSP extensions in EditorView and exercises LSP completion source (normal + range apply + error)", async () => {
    const flushPendingSync = vi.fn(async () => {});
    const onGoToLocation = vi.fn();
    let running = true;

    const extensions = createLspExtensions({
      fileName: "main.ts",
      getFilePath: () => "/proj/main.ts",
      isServerRunning: () => running,
      flushPendingSync,
      onGoToLocation,
    });

    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({
        doc: "console.lo",
        extensions,
      }),
      parent,
    });

    const sources = view.state.languageDataAt<unknown>("autocomplete", 10);
    const lspSource = sources.find((s) => typeof s === "function") as (
      ctx: CompletionContext
    ) => Promise<{ from: number; options: Array<{ label: string; apply?: unknown }> } | null>;
    expect(lspSource).toBeDefined();

    // Server stopped -> null
    running = false;
    expect(await lspSource(new CompletionContext(view.state, 10, true))).toBeNull();

    // Server running + items (including custom replace range)
    running = true;
    vi.spyOn(lspLib, "lspCompletion").mockResolvedValueOnce([
      {
        label: "log",
        kind: "method",
        detail: "(...data: any[]) => void",
        documentation: "Logs to console",
        insertText: "log()",
        replaceStartLine: 0,
        replaceStartCharacter: 8,
        replaceEndLine: 0,
        replaceEndCharacter: 10,
      },
      {
        label: "warn",
        kind: "method",
      },
    ]);

    const res = await lspSource(new CompletionContext(view.state, 10, false));
    expect(res).not.toBeNull();
    expect(res!.options).toHaveLength(2);
    expect(flushPendingSync).toHaveBeenCalled();

    // Execute range-based apply callback
    const applyFn = res!.options[0].apply as (
      v: EditorView,
      c: unknown,
      from: number,
      to: number
    ) => void;
    applyFn(view, res!.options[0], 8, 10);
    expect(view.state.doc.toString()).toBe("console.log()");

    // Error from lspCompletion returns null gracefully
    vi.spyOn(lspLib, "lspCompletion").mockRejectedValueOnce(new Error("lsp busy"));
    expect(await lspSource(new CompletionContext(view.state, 10, true))).toBeNull();

    view.destroy();
    parent.remove();
  });
});
