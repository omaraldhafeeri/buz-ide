import {
  Extension,
  RangeSet,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  GutterMarker,
  WidgetType,
  gutter,
  hoverTooltip,
} from "@codemirror/view";
import { DapVariable, dapEvaluate } from "@/lib/dap";

export interface DapGutterBreakpoint {
  line: number;
  kind: "normal" | "conditional" | "logpoint";
  tooltip?: string;
}

export interface DapEditorStatePayload {
  breakpoints: DapGutterBreakpoint[];
  activeExecutionLine: number | null;
  inlineVariables: DapVariable[];
  sessionId: string | null;
  frameId: number | null;
}

export const setDapEditorStateEffect = StateEffect.define<DapEditorStatePayload>();

class BreakpointMarker extends GutterMarker {
  readonly kind: "normal" | "conditional" | "logpoint";
  readonly isActive: boolean;
  readonly tip: string;

  constructor(
    kind: "normal" | "conditional" | "logpoint",
    isActive: boolean,
    tip?: string
  ) {
    super();
    this.kind = kind;
    this.isActive = isActive;
    this.tip = tip ?? "";
  }

  eq(other: BreakpointMarker): boolean {
    return (
      this.kind === other.kind &&
      this.isActive === other.isActive &&
      this.tip === other.tip
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement("span");
    if (this.kind === "logpoint") {
      el.className = "buz-dap-bp-logpoint";
      el.textContent = "◆";
      el.title = this.tip || "Logpoint — Click to remove";
      return el;
    }
    if (this.kind === "conditional") {
      el.className = this.isActive
        ? "buz-dap-bp-dot buz-dap-bp-conditional buz-dap-bp-active"
        : "buz-dap-bp-dot buz-dap-bp-conditional";
      el.textContent = "?";
      el.title = this.tip || "Conditional Breakpoint — Click to remove";
      return el;
    }
    el.className = this.isActive
      ? "buz-dap-bp-dot buz-dap-bp-active"
      : "buz-dap-bp-dot";
    el.title = this.isActive
      ? "Breakpoint (Paused Here) — Click to remove"
      : "Breakpoint — Click to remove";
    return el;
  }
}

class ActiveExecutionMarker extends GutterMarker {
  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "buz-dap-exec-arrow";
    el.textContent = "▶";
    el.title = "Current execution line";
    return el;
  }
}

class InlineVarWidget extends WidgetType {
  readonly label: string;
  constructor(label: string) {
    super();
    this.label = label;
  }
  eq(other: InlineVarWidget): boolean {
    return this.label === other.label;
  }
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-dap-inline-val";
    span.textContent = `  ${this.label}`;
    return span;
  }
}

const execArrowMarker = new ActiveExecutionMarker();
const spacerBpMarker = new BreakpointMarker("normal", false);

const activeLineDecoration = Decoration.line({
  attributes: { class: "cm-dap-active-line" },
});

const dapStateField = StateField.define<DapEditorStatePayload>({
  create() {
    return {
      breakpoints: [],
      activeExecutionLine: null,
      inlineVariables: [],
      sessionId: null,
      frameId: null,
    };
  },
  update(value, tr) {
    for (const eff of tr.effects) {
      if (eff.is(setDapEditorStateEffect)) {
        return eff.value;
      }
    }
    return value;
  },
});

/**
 * Computes both:
 * 1. Amber highlight on the paused active execution line.
 * 2. JetBrains/VS Code-style Inline Variable Values at the end of lines up to the paused line.
 */
const dapDecorations = EditorView.decorations.compute(
  [dapStateField],
  (state): DecorationSet => {
    const { activeExecutionLine, inlineVariables } = state.field(dapStateField);
    if (!activeExecutionLine || activeExecutionLine < 1 || activeExecutionLine > state.doc.lines) {
      return Decoration.none;
    }

    const widgets: Array<ReturnType<Decoration["range"]>> = [];
    const activeLine = state.doc.line(activeExecutionLine);
    widgets.push(activeLineDecoration.range(activeLine.from));

    if (inlineVariables.length > 0) {
      const varMap = new Map(inlineVariables.map((v) => [v.name, v.value]));
      const startLine = Math.max(1, activeExecutionLine - 25);

      for (let ln = startLine; ln <= activeExecutionLine; ln++) {
        const lineObj = state.doc.line(ln);
        const text = lineObj.text;
        if (!text.trim() || text.trim().startsWith("#") || text.trim().startsWith("//")) {
          continue;
        }
        const matched: string[] = [];
        const seen = new Set<string>();
        const identRegex = /\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g;
        let m: RegExpExecArray | null;
        while ((m = identRegex.exec(text)) !== null) {
          const name = m[1];
          if (seen.has(name) || !varMap.has(name)) continue;
          seen.add(name);
          const val = varMap.get(name)!;
          const compact = val.length > 28 ? val.slice(0, 27) + "…" : val;
          matched.push(`${name} = ${compact}`);
          if (matched.length >= 3) break;
        }
        if (matched.length > 0) {
          widgets.push(
            Decoration.widget({
              widget: new InlineVarWidget(matched.join(", ")),
              side: 1,
            }).range(lineObj.to)
          );
        }
      }
    }

    return Decoration.set(widgets, true);
  }
);

/**
 * Hover-to-Inspect: when paused in a DAP session, hovering any variable
 * evaluates it via DAP `evaluate(..., "hover")` and displays a crisp value pill.
 */
const dapHoverInspector = hoverTooltip(async (view, pos) => {
  const { activeExecutionLine, sessionId, frameId } = view.state.field(dapStateField);
  if (!activeExecutionLine || !sessionId) return null;

  const line = view.state.doc.lineAt(pos);
  const offset = pos - line.from;
  const text = line.text;
  let start = offset;
  let end = offset;
  while (start > 0 && /[a-zA-Z0-9_.]/.test(text[start - 1])) start--;
  while (end < text.length && /[a-zA-Z0-9_]/.test(text[end])) end++;
  const expr = text.slice(start, end).trim();
  if (!expr || /^\d+$/.test(expr)) return null;

  try {
    const res = await dapEvaluate(sessionId, expr, frameId ?? undefined, "hover");
    if (!res.result) return null;
    return {
      pos: line.from + start,
      end: line.from + end,
      above: true,
      create() {
        const dom = document.createElement("div");
        dom.className = "cm-dap-hover-tooltip";
        dom.innerHTML = `<span class="cm-dap-hover-name"></span><span class="cm-dap-hover-type"></span><span class="cm-dap-hover-val"></span>`;
        (dom.querySelector(".cm-dap-hover-name") as HTMLElement).textContent = expr;
        (dom.querySelector(".cm-dap-hover-type") as HTMLElement).textContent = res.varType
          ? ` : ${res.varType}`
          : "";
        (dom.querySelector(".cm-dap-hover-val") as HTMLElement).textContent = ` = ${res.result}`;
        return { dom };
      },
    };
  } catch {
    return null;
  }
});

const dapTheme = EditorView.baseTheme({
  ".cm-dap-gutter": {
    width: "18px",
    minWidth: "18px",
    cursor: "pointer",
    userSelect: "none",
  },
  ".cm-dap-gutter .cm-gutterElement": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "0 2px",
  },
  ".cm-dap-gutter .cm-gutterElement:hover::before": {
    content: '""',
    width: "8px",
    height: "8px",
    borderRadius: "9999px",
    backgroundColor: "rgba(239, 68, 68, 0.35)",
  },
  ".cm-dap-gutter .cm-gutterElement:has(.buz-dap-bp-dot):hover::before, .cm-dap-gutter .cm-gutterElement:has(.buz-dap-bp-logpoint):hover::before, .cm-dap-gutter .cm-gutterElement:has(.buz-dap-exec-arrow):hover::before": {
    display: "none",
  },
  ".buz-dap-bp-dot": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "10px",
    height: "10px",
    borderRadius: "9999px",
    backgroundColor: "#ef4444",
    color: "#ffffff",
    fontSize: "8px",
    fontWeight: "800",
    lineHeight: "1",
    boxShadow: "0 0 0 1.5px rgba(239, 68, 68, 0.35)",
  },
  ".buz-dap-bp-conditional": {
    backgroundColor: "#f97316",
    boxShadow: "0 0 0 1.5px rgba(249, 115, 22, 0.45)",
  },
  ".buz-dap-bp-logpoint": {
    color: "#a855f7",
    fontSize: "11px",
    lineHeight: "1",
    fontWeight: "700",
  },
  ".buz-dap-bp-active": {
    backgroundColor: "#f59e0b",
    boxShadow: "0 0 0 2px rgba(245, 158, 11, 0.55)",
  },
  ".buz-dap-exec-arrow": {
    color: "#f59e0b",
    fontSize: "10px",
    lineHeight: "1",
    fontWeight: "700",
  },
  ".cm-dap-active-line": {
    backgroundColor: "rgba(245, 158, 11, 0.16) !important",
    boxShadow: "inset 2px 0 0 #f59e0b",
  },
  ".cm-dap-inline-val": {
    display: "inline-block",
    marginLeft: "12px",
    padding: "0 6px",
    borderRadius: "4px",
    fontSize: "0.85em",
    fontStyle: "italic",
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    color: "#d97706",
    pointerEvents: "none",
    userSelect: "none",
  },
  ".cm-dap-hover-tooltip": {
    padding: "4px 8px",
    borderRadius: "6px",
    fontFamily: "var(--font-mono, monospace)",
    fontSize: "11px",
    backgroundColor: "hsl(var(--popover))",
    color: "hsl(var(--popover-foreground))",
    border: "1px solid hsl(var(--border))",
    boxShadow: "0 4px 12px rgba(0, 0, 0, 0.25)",
  },
  ".cm-dap-hover-name": {
    fontWeight: "600",
  },
  ".cm-dap-hover-type": {
    opacity: "0.7",
  },
  ".cm-dap-hover-val": {
    color: "#10b981",
    fontWeight: "600",
  },
});

export function createDapCodeMirrorExtensions(
  onToggleLine: (lineNumber: number) => void
): Extension {
  const bpGutter = gutter({
    class: "cm-dap-gutter",
    markers(view) {
      const { breakpoints, activeExecutionLine } = view.state.field(dapStateField);
      const bpMap = new Map(breakpoints.map((b) => [b.line, b]));
      const allLines = new Set<number>(breakpoints.map((b) => b.line));
      if (activeExecutionLine) allLines.add(activeExecutionLine);

      const sorted = Array.from(allLines)
        .filter((l) => l >= 1 && l <= view.state.doc.lines)
        .sort((a, b) => a - b);

      const ranges = sorted.map((lineNum) => {
        const from = view.state.doc.line(lineNum).from;
        const bp = bpMap.get(lineNum);
        const isActive = activeExecutionLine === lineNum;
        if (bp) {
          return new BreakpointMarker(bp.kind, isActive, bp.tooltip).range(from);
        }
        return execArrowMarker.range(from);
      });

      return RangeSet.of(ranges, true);
    },
    initialSpacer: () => spacerBpMarker,
    domEventHandlers: {
      mousedown(view, line) {
        const lineNum = view.state.doc.lineAt(line.from).number;
        onToggleLine(lineNum);
        return true;
      },
    },
  });

  return [dapStateField, dapDecorations, dapHoverInspector, bpGutter, dapTheme];
}
