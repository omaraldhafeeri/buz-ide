import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { resolveCodeFontStack } from "@/lib/fonts";

/**
 * Semantic syntax palette driven by Buz Theme Contract v1.0 CSS variables
 * (--buz-syn-*), enabling zero-flicker atomic theme hot-reload.
 */
export const githubDarkHighlightStyle = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--buz-syn-comment)", fontStyle: "italic" },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword], color: "var(--buz-syn-keyword)" },
  { tag: [t.operator, t.derefOperator], color: "var(--buz-syn-operator)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: "var(--buz-syn-function)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.escape], color: "var(--buz-syn-string)" },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.self], color: "var(--buz-syn-number)" },
  { tag: [t.propertyName, t.attributeName, t.constant(t.variableName)], color: "var(--buz-syn-property)" },
  { tag: [t.className, t.typeName, t.namespace, t.macroName], color: "var(--buz-syn-type)" },
  { tag: [t.variableName, t.definition(t.variableName)], color: "var(--buz-syn-variable)" },
  { tag: [t.punctuation, t.separator, t.bracket, t.paren, t.brace, t.squareBracket], color: "var(--buz-syn-punctuation)" },
  { tag: [t.tagName], color: "var(--buz-syn-tag)" },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], color: "var(--buz-syn-number)", fontWeight: "600" },
  { tag: [t.link, t.url], color: "var(--buz-syn-string)", textDecoration: "underline" },
  { tag: [t.strong], color: "var(--buz-syn-variable)", fontWeight: "600" },
  { tag: [t.emphasis], color: "var(--buz-syn-variable)", fontStyle: "italic" },
  { tag: [t.strikethrough], textDecoration: "line-through", color: "var(--buz-syn-comment)" },
  { tag: [t.inserted], color: "var(--buz-syn-inserted)" },
  { tag: [t.deleted], color: "var(--buz-syn-deleted)" },
  { tag: [t.invalid], color: "var(--buz-syn-invalid)", textDecoration: "underline wavy" },
]);

export function createBuzEditorTheme(fontSize: number, fontFamily?: string) {
  return [
    syntaxHighlighting(githubDarkHighlightStyle, { fallback: true }),
    EditorView.theme(
      {
        "&": {
          height: "100%",
          fontSize: `${fontSize}px`,
          color: "hsl(var(--buz-editor-fg))",
          backgroundColor: "hsl(var(--buz-editor-bg))",
        },
        ".cm-content": {
          caretColor: "hsl(var(--buz-editor-cursor))",
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: "hsl(var(--buz-editor-cursor))",
        },
        "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
          {
            backgroundColor: "hsl(var(--buz-editor-selection))",
          },
        ".cm-scroller": {
          overflow: "auto",
          backgroundColor: "hsl(var(--buz-editor-bg))",
          fontFamily: resolveCodeFontStack(fontFamily),
          lineHeight: "1.6",
        },
        ".cm-gutters": {
          backgroundColor: "hsl(var(--buz-editor-gutter-bg))",
          borderRight: "1px solid hsl(var(--border))",
          color: "hsl(var(--buz-editor-gutter-fg))",
        },
        ".cm-activeLineGutter": {
          backgroundColor: "hsl(var(--buz-editor-active-line))",
          color: "hsl(var(--foreground))",
        },
        ".cm-activeLine": {
          backgroundColor: "hsl(var(--buz-editor-active-line) / 0.65)",
        },
        ".cm-matchingBracket, .cm-nonmatchingBracket": {
          backgroundColor: "hsl(var(--buz-editor-selection))",
          outline: "1px solid hsl(var(--buz-editor-gutter-fg))",
        },
        "&.cm-focused": {
          outline: "none",
        },
        /* LSP Tooltips, Autocomplete & Diagnostics */
        ".cm-tooltip": {
          backgroundColor: "hsl(var(--popover))",
          border: "1px solid hsl(var(--border))",
          borderRadius: "6px",
          color: "hsl(var(--popover-foreground))",
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.35)",
        },
        ".cm-tooltip-autocomplete": {
          "& > ul": {
            fontFamily: resolveCodeFontStack(fontFamily),
            fontSize: "12px",
            maxHeight: "240px",
          },
          "& > ul > li": {
            padding: "3px 8px",
          },
          "& > ul > li[aria-selected]": {
            backgroundColor: "hsl(var(--accent))",
            color: "hsl(var(--accent-foreground))",
          },
        },
        ".cm-completionDetail": {
          color: "hsl(var(--muted-foreground))",
          fontStyle: "normal",
          marginLeft: "8px",
        },
        ".cm-completionInfo": {
          backgroundColor: "hsl(var(--popover))",
          border: "1px solid hsl(var(--border))",
          borderRadius: "6px",
          padding: "8px 10px",
          fontSize: "12px",
          color: "hsl(var(--popover-foreground))",
          maxWidth: "380px",
          whiteSpace: "pre-wrap",
        },
        ".cm-buz-hover": {
          padding: "8px 10px",
          maxWidth: "520px",
          maxHeight: "280px",
          overflow: "auto",
        },
        ".cm-buz-hover-text": {
          margin: 0,
          fontFamily: resolveCodeFontStack(fontFamily),
          fontSize: "12px",
          lineHeight: "1.45",
          whiteSpace: "pre-wrap",
          color: "hsl(var(--popover-foreground))",
        },
        ".cm-tooltip-lint": {
          padding: "4px 0",
          maxWidth: "460px",
        },
        ".cm-diagnostic": {
          padding: "4px 10px",
          fontSize: "12px",
          lineHeight: "1.4",
        },
        ".cm-diagnostic-error": {
          borderLeft: "3px solid #ef4444",
        },
        ".cm-diagnostic-warning": {
          borderLeft: "3px solid #f59e0b",
        },
        ".cm-diagnostic-info": {
          borderLeft: "3px solid #38bdf8",
        },
        ".cm-diagnosticSource": {
          color: "hsl(var(--muted-foreground))",
          fontSize: "11px",
          marginTop: "2px",
        },
        ".cm-lintRange-error": {
          backgroundImage: "none",
          textDecoration: "underline wavy #ef4444",
          textUnderlineOffset: "2px",
        },
        ".cm-lintRange-warning": {
          backgroundImage: "none",
          textDecoration: "underline wavy #f59e0b",
          textUnderlineOffset: "2px",
        },
        ".cm-panel.cm-panel-lint": {
          backgroundColor: "hsl(var(--background))",
          borderTop: "1px solid hsl(var(--border))",
          color: "hsl(var(--foreground))",
        },
        ".cm-panel.cm-panel-lint ul": {
          maxHeight: "150px",
          overflowY: "auto",
        },
        ".cm-panel.cm-panel-lint ul [aria-selected]": {
          backgroundColor: "hsl(var(--accent))",
          color: "hsl(var(--accent-foreground))",
        },
        ".cm-lintRange-info": {
          backgroundImage: "none",
          textDecoration: "underline wavy #38bdf8",
          textUnderlineOffset: "2px",
        },
      },
      { dark: true }
    ),
  ];
}
