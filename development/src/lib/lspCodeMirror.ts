import {
  acceptCompletion,
  autocompletion,
  Completion,
  CompletionContext,
  CompletionResult,
  completionKeymap,
} from "@codemirror/autocomplete";
import { Diagnostic, lintGutter, lintKeymap, nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { EditorState, Extension, Prec, Text } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap } from "@codemirror/view";
import {
  LspDiagnostic,
  lspCompletion,
  lspDefinition,
  lspHover,
} from "@/lib/lsp";
import { createSyntaxCompletionExtensions } from "@/lib/syntaxCompletions";

export interface LspPosition {
  line: number;
  character: number;
}

export function offsetToLspPos(doc: Text, offset: number): LspPosition {
  const clamped = Math.max(0, Math.min(offset, doc.length));
  const line = doc.lineAt(clamped);
  return {
    line: line.number - 1,
    character: clamped - line.from,
  };
}

export function lspPosToOffset(
  doc: Text,
  lineZeroBased: number,
  character: number
): number {
  const lineNum = Math.max(1, Math.min(lineZeroBased + 1, doc.lines));
  const line = doc.line(lineNum);
  const col = Math.max(0, Math.min(character, line.length));
  return line.from + col;
}

export function mapLspDiagnosticsToCodeMirror(
  doc: Text,
  items: LspDiagnostic[]
): Diagnostic[] {
  return items.map((d) => {
    const from = lspPosToOffset(doc, d.startLine, d.startCharacter);
    let to = lspPosToOffset(doc, d.endLine, d.endCharacter);
    if (to <= from) {
      to = Math.min(from + 1, doc.length);
    }
    const severity: Diagnostic["severity"] =
      d.severity === "error"
        ? "error"
        : d.severity === "warning"
          ? "warning"
          : "info";

    const sourceTag = [d.source, d.code].filter(Boolean).join(" ");
    return {
      from,
      to,
      severity,
      message: d.message,
      source: sourceTag || undefined,
    };
  });
}

export interface LspExtensionOptions {
  fileName: string;
  getFilePath: () => string | null;
  isServerRunning: () => boolean;
  flushPendingSync: () => Promise<void>;
  onGoToLocation: (filePath: string, line: number, column: number) => void;
}

export function createLspExtensions(opts: LspExtensionOptions): Extension[] {
  const lspCompletionSource = async (
    context: CompletionContext
  ): Promise<CompletionResult | null> => {
    const filePath = opts.getFilePath();
    if (!filePath || !opts.isServerRunning()) return null;

    const word = context.matchBefore(/[\w$]+/);
    const charBefore =
      context.pos > 0
        ? context.state.doc.sliceString(context.pos - 1, context.pos)
        : "";
    const twoBefore =
      context.pos > 1
        ? context.state.doc.sliceString(context.pos - 2, context.pos)
        : "";
    const isTriggerChar =
      charBefore === "." ||
      charBefore === ":" ||
      charBefore === "<" ||
      twoBefore === "->";

    if (!context.explicit && !word && !isTriggerChar) {
      return null;
    }

    await opts.flushPendingSync();
    if (context.aborted) return null;
    const pos = offsetToLspPos(context.state.doc, context.pos);

    let items;
    try {
      items = await lspCompletion(filePath, pos.line, pos.character);
    } catch {
      return null;
    }
    if (context.aborted || !items || items.length === 0) return null;

    const options: Completion[] = items.map((item, idx) => {
      const insertStr = item.insertText ?? item.label;
      const hasRange =
        item.replaceStartLine != null &&
        item.replaceStartCharacter != null &&
        item.replaceEndLine != null &&
        item.replaceEndCharacter != null;
      return {
        label: item.label,
        type: item.kind,
        detail: item.detail ?? undefined,
        info: item.documentation ?? undefined,
        apply: hasRange
          ? (view, _completion, _from, _to) => {
              const rFrom = lspPosToOffset(
                view.state.doc,
                item.replaceStartLine!,
                item.replaceStartCharacter!
              );
              const rTo = lspPosToOffset(
                view.state.doc,
                item.replaceEndLine!,
                item.replaceEndCharacter!
              );
              view.dispatch({
                changes: { from: rFrom, to: Math.max(rFrom, rTo, _to), insert: insertStr },
                selection: { anchor: rFrom + insertStr.length },
              });
            }
          : insertStr,
        // Prioritize LSP semantic completions above static syntax completions
        boost: 60 - Math.min(idx, 50),
      };
    });

    return {
      from: word ? word.from : context.pos,
      options,
      validFor: /^[\w$]*$/,
    };
  };

  const lspHoverExt = hoverTooltip(
    async (view, pos) => {
      const filePath = opts.getFilePath();
      if (!filePath || !opts.isServerRunning()) return null;

      await opts.flushPendingSync();
      const lspPos = offsetToLspPos(view.state.doc, pos);

      let result;
      try {
        result = await lspHover(filePath, lspPos.line, lspPos.character);
      } catch {
        return null;
      }
      if (!result || !result.contents.trim()) return null;

      const from =
        result.startLine != null && result.startCharacter != null
          ? lspPosToOffset(view.state.doc, result.startLine, result.startCharacter)
          : pos;
      const to =
        result.endLine != null && result.endCharacter != null
          ? lspPosToOffset(view.state.doc, result.endLine, result.endCharacter)
          : pos;

      return {
        pos: from,
        end: to > from ? to : undefined,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className = "cm-buz-hover";
          const pre = document.createElement("pre");
          pre.className = "cm-buz-hover-text";
          pre.textContent = result.contents;
          dom.appendChild(pre);
          return { dom };
        },
      };
    },
    { hoverTime: 350 }
  );

  const triggerDefinition = async (view: EditorView, offset?: number) => {
    const filePath = opts.getFilePath();
    if (!filePath || !opts.isServerRunning()) return;

    await opts.flushPendingSync();
    const targetOffset = offset ?? view.state.selection.main.head;
    const lspPos = offsetToLspPos(view.state.doc, targetOffset);

    try {
      const locations = await lspDefinition(filePath, lspPos.line, lspPos.character);
      const first = locations[0];
      if (first) {
        opts.onGoToLocation(first.filePath, first.line, first.column);
      }
    } catch {
      // Ignore transient LSP errors
    }
  };

  const definitionKeymap = keymap.of([
    ...completionKeymap,
    ...lintKeymap,
    {
      key: "F8",
      run: nextDiagnostic,
    },
    {
      key: "Shift-F8",
      run: previousDiagnostic,
    },
    {
      key: "F12",
      run: (view) => {
        void triggerDefinition(view);
        return true;
      },
    },
  ]);

  const ctrlClickDefinition = EditorView.domEventHandlers({
    mousedown: (event, view) => {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      if (!opts.isServerRunning()) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos == null) return false;
      event.preventDefault();
      void triggerDefinition(view, pos);
      return true;
    },
  });

  return [
    lintGutter(),
    // Register LSP completion via languageData (NOT override) so built-in HTML/CSS/JS/Python/Go
    // syntax completions and our custom Rust/Java/C++ completions ALWAYS remain active!
    EditorState.languageData.of(() => [{ autocomplete: lspCompletionSource }]),
    ...createSyntaxCompletionExtensions(opts.fileName),
    autocompletion({
      activateOnTyping: true,
      selectOnOpen: true,
      maxRenderedOptions: 40,
    }),
    // Accept the highlighted autocomplete suggestion on Tab (before indentWithTab runs);
    // falls through to normal indentation whenever the completion popup is closed.
    Prec.highest(
      keymap.of([
        {
          key: "Tab",
          run: acceptCompletion,
        },
      ])
    ),
    lspHoverExt,
    definitionKeymap,
    ctrlClickDefinition,
  ];
}
