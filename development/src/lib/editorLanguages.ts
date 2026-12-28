import { Extension } from "@codemirror/state";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { go } from "@codemirror/lang-go";
import { python } from "@codemirror/lang-python";
import { autoCloseTags, javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { rust } from "@codemirror/lang-rust";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";

export interface LanguageSpec {
  label: string;
  extension: Extension | null;
}

export function detectLanguage(fileName: string): LanguageSpec {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : "";

  switch (ext) {
    case ".html":
    case ".htm":
      return { label: "HTML", extension: html() };
    case ".svg":
      return { label: "SVG", extension: html() };
    case ".css":
      return { label: "CSS", extension: css() };
    case ".java":
      return { label: "Java", extension: java() };
    case ".c":
    case ".h":
      return { label: "C", extension: cpp() };
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return { label: "C++", extension: cpp() };
    case ".go":
      return { label: "Go", extension: go() };
    case ".py":
      return { label: "Python", extension: python() };
    case ".js":
    case ".mjs":
    case ".cjs":
      return { label: "JavaScript", extension: javascript() };
    case ".jsx":
      return { label: "JSX", extension: [javascript({ jsx: true }), autoCloseTags] };
    case ".ts":
      return { label: "TypeScript", extension: javascript({ typescript: true }) };
    case ".tsx":
      return {
        label: "TSX",
        extension: [javascript({ typescript: true, jsx: true }), autoCloseTags],
      };
    case ".rs":
      return { label: "Rust", extension: rust() };
    case ".json":
      return { label: "JSON", extension: json() };
    case ".md":
    case ".markdown":
      return { label: "Markdown", extension: markdown() };
    default:
      return { label: "Plain Text", extension: null };
  }
}

/**
 * Extracts a compact, line-numbered snippet around `cursorLine` (1-indexed)
 * so "Ask Agent" sends focused local context without burning tokens.
 */
export function extractSurroundingSnippet(
  content: string,
  cursorLine: number,
  radius = 12
): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(1, cursorLine - radius);
  const end = Math.min(lines.length, cursorLine + radius);

  const out: string[] = [];
  for (let i = start; i <= end; i++) {
    const marker = i === cursorLine ? ">" : " ";
    out.push(`${marker} ${String(i).padStart(4, " ")} | ${lines[i - 1] ?? ""}`);
  }
  return out.join("\n");
}
