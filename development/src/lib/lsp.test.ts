// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState, Text } from "@codemirror/state";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { rust } from "@codemirror/lang-rust";
import { java } from "@codemirror/lang-java";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import {
  getLspLanguageId,
  listenLspDiagnostics,
  lspCompletion,
  lspDefinition,
  lspDidChange,
  lspDidClose,
  lspDidOpen,
  lspDidSave,
  lspHover,
  lspRestart,
  lspShutdownAll,
  normalizeLspPath,
  type LspDiagnosticsEvent,
} from "./lsp";
import {
  createLspExtensions,
  lspPosToOffset,
  mapLspDiagnosticsToCodeMirror,
  offsetToLspPos,
} from "./lspCodeMirror";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

async function collectAllCompletions(state: EditorState, pos: number) {
  const sources = state.languageDataAt<
    (ctx: CompletionContext) => unknown
  >("autocomplete", pos);
  const ctx = new CompletionContext(state, pos, true);
  const labels: string[] = [];
  for (const src of sources) {
    const res = (await src(ctx)) as { options?: Array<{ label: string }> } | null;
    if (res?.options) {
      for (const opt of res.options) {
        labels.push(opt.label);
      }
    }
  }
  return labels;
}

describe("LSP language mapping & CodeMirror position conversion", () => {
  it("maps supported file extensions to standard LSP language IDs", () => {
    expect(getLspLanguageId("main.rs")).toBe("rust");
    expect(getLspLanguageId("app.ts")).toBe("typescript");
    expect(getLspLanguageId("app.tsx")).toBe("typescriptreact");
    expect(getLspLanguageId("index.js")).toBe("javascript");
    expect(getLspLanguageId("App.jsx")).toBe("javascriptreact");
    expect(getLspLanguageId("script.py")).toBe("python");
    expect(getLspLanguageId("main.go")).toBe("go");
    expect(getLspLanguageId("main.c")).toBe("c");
    expect(getLspLanguageId("main.cpp")).toBe("cpp");
    expect(getLspLanguageId("Main.java")).toBe("java");
    expect(getLspLanguageId("index.html")).toBe("html");
    expect(getLspLanguageId("style.css")).toBe("css");
    expect(getLspLanguageId("data.json")).toBe("json");
    expect(getLspLanguageId("README.txt")).toBeNull();
    expect(getLspLanguageId("Makefile")).toBeNull();
  });

  it("normalizes Windows and POSIX paths consistently", () => {
    expect(normalizeLspPath("C:\\Users\\dev\\Main.py")).toBe(
      "c:/users/dev/main.py"
    );
  });

  it("converts offsets to LSP positions and clamps out-of-range diagnostics safely", () => {
    const doc = Text.of(["const x = 1;", "console.log(x);"]);
    const pos = offsetToLspPos(doc, 15);
    expect(pos).toEqual({ line: 1, character: 2 });
    expect(lspPosToOffset(doc, 1, 2)).toBe(15);

    const mapped = mapLspDiagnosticsToCodeMirror(doc, [
      {
        startLine: 1,
        startCharacter: 0,
        endLine: 1,
        endCharacter: 7,
        severity: "error",
        message: "Cannot find name 'console'.",
        source: "ts",
        code: "2304",
      },
      {
        startLine: 99,
        startCharacter: 99,
        endLine: 99,
        endCharacter: 99,
        severity: "warning",
        message: "Out of bounds warning",
      },
    ]);

    expect(mapped).toHaveLength(2);
    expect(mapped[0].severity).toBe("error");
    expect(mapped[0].source).toBe("ts 2304");
    expect(mapped[1].to).toBeLessThanOrEqual(doc.length);
  });
});

describe("Practical Syntax Completion & Built-in Linting (no LSP required)", () => {
  const dummyLspOpts = (fileName: string) => ({
    fileName,
    getFilePath: () => `/tmp/${fileName}`,
    isServerRunning: () => false,
    flushPendingSync: async () => {},
    onGoToLocation: () => {},
  });

  it("preserves built-in HTML tag completion alongside LSP extension", async () => {
    const state = EditorState.create({
      doc: "<di",
      extensions: [html(), ...createLspExtensions(dummyLspOpts("index.html"))],
    });
    const labels = await collectAllCompletions(state, 3);
    expect(labels).toContain("div");
  });

  it("preserves built-in CSS property completion alongside LSP extension", async () => {
    const state = EditorState.create({
      doc: "body { disp",
      extensions: [css(), ...createLspExtensions(dummyLspOpts("style.css"))],
    });
    const labels = await collectAllCompletions(state, 11);
    expect(labels).toContain("display");
  });

  it("provides Rust keyword/macro completions and local identifier completion", async () => {
    const doc = "let myCustomCounter = 1;\npri";
    const state = EditorState.create({
      doc,
      extensions: [rust(), ...createLspExtensions(dummyLspOpts("main.rs"))],
    });
    const labels = await collectAllCompletions(state, doc.length);
    expect(labels).toContain("println!");
    expect(labels).toContain("myCustomCounter");
  });

  it("provides Java snippet & keyword completions", async () => {
    const doc = "public class Main { sou";
    const state = EditorState.create({
      doc,
      extensions: [java(), ...createLspExtensions(dummyLspOpts("Main.java"))],
    });
    const labels = await collectAllCompletions(state, doc.length);
    expect(labels).toContain("sout");
    expect(labels).toContain("psvm");
  });

  it("lints malformed JSON immediately via built-in jsonParseLinter", () => {
    const state = EditorState.create({
      doc: '{"name": "Buz IDE",}',
      extensions: [json()],
    });
    const diagnostics = jsonParseLinter()({ state } as never);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0].severity).toBe("error");
  });
});

describe("LSP IPC commands & browser fallbacks", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedListen.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("returns safe no-op fallbacks outside Tauri runtime", async () => {
    expect(await lspDidOpen("typescript", "/proj/a.ts", "const a = 1;")).toBeNull();
    await expect(lspDidChange("/proj/a.ts", "const a = 2;")).resolves.toBeUndefined();
    await expect(lspDidSave("/proj/a.ts", "const a = 2;")).resolves.toBeUndefined();
    await expect(lspDidClose("/proj/a.ts")).resolves.toBeUndefined();
    expect(await lspCompletion("/proj/a.ts", 0, 5)).toEqual([]);
    expect(await lspHover("/proj/a.ts", 0, 5)).toBeNull();
    expect(await lspDefinition("/proj/a.ts", 0, 5)).toEqual([]);
    await expect(lspRestart("typescript")).resolves.toBeUndefined();
    await expect(lspShutdownAll()).resolves.toBeUndefined();

    const unlisten = await listenLspDiagnostics(() => {});
    expect(() => unlisten()).not.toThrow();
    expect(mockedInvoke).not.toHaveBeenCalled();
    expect(mockedListen).not.toHaveBeenCalled();
  });

  it("forwards all LSP lifecycle, query, and diagnostic events in Tauri runtime", async () => {
    setTauri(true);
    mockedInvoke
      .mockResolvedValueOnce({
        languageId: "typescript",
        serverKey: "ts",
        serverName: "typescript-language-server",
        status: "running",
        error: null,
      })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([{ label: "console", kind: "variable" }])
      .mockResolvedValueOnce({ contents: "var console: Console" })
      .mockResolvedValueOnce([{ filePath: "/proj/defs.ts", line: 1, column: 0, endLine: 1, endColumn: 5 }])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);

    const unlistenSpy = vi.fn();
    mockedListen.mockImplementationOnce(async (_event, handler) => {
      handler({
        event: "lsp:diagnostics",
        id: 1,
        payload: {
          filePath: "/proj/a.ts",
          uri: "file:///proj/a.ts",
          diagnostics: [],
        },
      });
      return unlistenSpy;
    });

    const opened = await lspDidOpen("typescript", "/proj/a.ts", "const a = 1;");
    expect(opened?.status).toBe("running");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_did_open", {
      languageId: "typescript",
      filePath: "/proj/a.ts",
      content: "const a = 1;",
    });

    await lspDidChange("/proj/a.ts", "const a = 2;");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_did_change", {
      filePath: "/proj/a.ts",
      content: "const a = 2;",
    });

    await lspDidSave("/proj/a.ts", "const a = 2;");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_did_save", {
      filePath: "/proj/a.ts",
      content: "const a = 2;",
    });

    await lspDidClose("/proj/a.ts");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_did_close", {
      filePath: "/proj/a.ts",
    });

    const items = await lspCompletion("/proj/a.ts", 0, 3);
    expect(items).toHaveLength(1);
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_completion", {
      filePath: "/proj/a.ts",
      line: 0,
      character: 3,
    });

    const hover = await lspHover("/proj/a.ts", 0, 3);
    expect(hover?.contents).toContain("Console");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_hover", {
      filePath: "/proj/a.ts",
      line: 0,
      character: 3,
    });

    const defs = await lspDefinition("/proj/a.ts", 0, 3);
    expect(defs[0].filePath).toBe("/proj/defs.ts");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_definition", {
      filePath: "/proj/a.ts",
      line: 0,
      character: 3,
    });

    await lspRestart("typescript");
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_restart", {
      languageId: "typescript",
    });

    await lspShutdownAll();
    expect(mockedInvoke).toHaveBeenCalledWith("lsp_shutdown_all");

    const events: LspDiagnosticsEvent[] = [];
    const unlisten = await listenLspDiagnostics((ev) => events.push(ev));
    expect(mockedListen).toHaveBeenCalledWith("lsp:diagnostics", expect.any(Function));
    expect(events).toEqual([{ filePath: "/proj/a.ts", uri: "file:///proj/a.ts", diagnostics: [] }]);
    unlisten();
    expect(unlistenSpy).toHaveBeenCalledOnce();
  });
});
