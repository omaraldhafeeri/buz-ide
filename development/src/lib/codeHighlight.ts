import type { CSSProperties } from "react";
import { LanguageSupport } from "@codemirror/language";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { go } from "@codemirror/lang-go";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";

export interface HighlightToken {
  text: string;
  style?: CSSProperties;
}

/**
 * Exact 1-to-1 mirror of `githubDarkHighlightStyle` in `src/lib/editorTheme.ts`
 * so code blocks in Agent Chat match the CodeMirror editor's syntax colors identically.
 */
const TOKEN_STYLES: Record<string, CSSProperties> = {
  comment: { color: "#8b949e", fontStyle: "italic" },
  keyword: { color: "#ff7b72" },
  operator: { color: "#ff7b72" },
  function: { color: "#d2a8ff" },
  string: { color: "#a5d6ff" },
  number: { color: "#79c0ff" },
  property: { color: "#79c0ff" },
  type: { color: "#ffa657" },
  variable: { color: "#e6edf3" },
  punctuation: { color: "#c9d1d9" },
  tag: { color: "#7ee787" },
  heading: { color: "#79c0ff", fontWeight: 600 },
  link: { color: "#a5d6ff", textDecoration: "underline" },
  strong: { color: "#e6edf3", fontWeight: 600 },
  emphasis: { color: "#e6edf3", fontStyle: "italic" },
  strike: { color: "#8b949e", textDecoration: "line-through" },
  inserted: { color: "#7ee787" },
  deleted: { color: "#ffa198" },
  invalid: { color: "#ffa198", textDecoration: "underline wavy" },
};

const buzTagHighlighter = tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "comment" },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
    ],
    class: "keyword",
  },
  { tag: [t.operator, t.derefOperator], class: "operator" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName],
    class: "function",
  },
  { tag: [t.string, t.special(t.string), t.regexp, t.escape], class: "string" },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.self], class: "number" },
  { tag: [t.propertyName, t.attributeName, t.constant(t.variableName)], class: "property" },
  { tag: [t.className, t.typeName, t.namespace, t.macroName], class: "type" },
  { tag: [t.variableName, t.definition(t.variableName)], class: "variable" },
  {
    tag: [t.punctuation, t.separator, t.bracket, t.paren, t.brace, t.squareBracket],
    class: "punctuation",
  },
  { tag: [t.tagName], class: "tag" },
  { tag: [t.heading, t.heading1, t.heading2, t.heading3], class: "heading" },
  { tag: [t.link, t.url], class: "link" },
  { tag: [t.strong], class: "strong" },
  { tag: [t.emphasis], class: "emphasis" },
  { tag: [t.strikethrough], class: "strike" },
  { tag: [t.inserted], class: "inserted" },
  { tag: [t.deleted], class: "deleted" },
  { tag: [t.invalid], class: "invalid" },
]);

const languageCache = new Map<string, LanguageSupport | null>();

function getLanguageSupport(langRaw: string): LanguageSupport | null {
  const key = langRaw.trim().toLowerCase();
  if (!key) return null;
  if (languageCache.has(key)) return languageCache.get(key) ?? null;

  let support: LanguageSupport | null = null;
  switch (key) {
    case "java":
      support = java();
      break;
    case "c":
    case "h":
    case "cpp":
    case "c++":
    case "cc":
    case "cxx":
    case "hpp":
      support = cpp();
      break;
    case "go":
    case "golang":
      support = go();
      break;
    case "py":
    case "python":
      support = python();
      break;
    case "js":
    case "javascript":
    case "mjs":
    case "cjs":
      support = javascript();
      break;
    case "jsx":
      support = javascript({ jsx: true });
      break;
    case "ts":
    case "typescript":
      support = javascript({ typescript: true });
      break;
    case "tsx":
      support = javascript({ typescript: true, jsx: true });
      break;
    case "rs":
    case "rust":
      support = rust();
      break;
    case "json":
    case "jsonc":
      support = json();
      break;
    case "md":
    case "markdown":
      support = markdown();
      break;
    default:
      support = null;
  }

  languageCache.set(key, support);
  return support;
}

/**
 * Highlights a code snippet using the exact CodeMirror/Lezer parser and
 * GitHub Dark Default token palette used by Buz IDE's main editor.
 */
export function highlightCodeTokens(code: string, language: string): HighlightToken[] {
  if (!code) return [];
  const support = getLanguageSupport(language);
  if (!support) {
    return [{ text: code, style: { color: "#e6edf3" } }];
  }

  try {
    const tree = support.language.parser.parse(code);
    const tokens: HighlightToken[] = [];
    let pos = 0;

    highlightTree(tree, buzTagHighlighter, (from, to, classes) => {
      if (from > pos) {
        tokens.push({
          text: code.slice(pos, from),
          style: { color: "#e6edf3" },
        });
      }
      const cls = classes.split(" ")[0];
      tokens.push({
        text: code.slice(from, to),
        style: TOKEN_STYLES[cls] ?? { color: "#e6edf3" },
      });
      pos = to;
    });

    if (pos < code.length) {
      tokens.push({
        text: code.slice(pos),
        style: { color: "#e6edf3" },
      });
    }
    return tokens;
  } catch {
    return [{ text: code, style: { color: "#e6edf3" } }];
  }
}

export function formatLanguageLabel(lang: string): string {
  const key = lang.trim().toLowerCase();
  const labels: Record<string, string> = {
    java: "Java",
    c: "C",
    cpp: "C++",
    "c++": "C++",
    go: "Go",
    golang: "Go",
    py: "Python",
    python: "Python",
    js: "JavaScript",
    javascript: "JavaScript",
    jsx: "JSX",
    ts: "TypeScript",
    typescript: "TypeScript",
    tsx: "TSX",
    rs: "Rust",
    rust: "Rust",
    json: "JSON",
    md: "Markdown",
    markdown: "Markdown",
    sh: "Shell",
    bash: "Bash",
    zsh: "Zsh",
    sql: "SQL",
    html: "HTML",
    css: "CSS",
  };
  return labels[key] ?? (lang.trim() ? lang.trim() : "Code");
}
