import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";

export interface LspDiagnostic {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string | null;
  code?: string | null;
}

export interface LspDiagnosticsEvent {
  filePath: string;
  uri: string;
  diagnostics: LspDiagnostic[];
}

export interface LspCompletionItem {
  label: string;
  kind: string;
  detail?: string | null;
  documentation?: string | null;
  insertText?: string | null;
  sortText?: string | null;
  filterText?: string | null;
  replaceStartLine?: number | null;
  replaceStartCharacter?: number | null;
  replaceEndLine?: number | null;
  replaceEndCharacter?: number | null;
}

export interface LspHoverResult {
  contents: string;
  startLine?: number | null;
  startCharacter?: number | null;
  endLine?: number | null;
  endCharacter?: number | null;
}

export interface LspLocation {
  filePath: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
}

export interface LspServerStatus {
  languageId: string;
  serverKey: string;
  serverName: string;
  status: "running" | "unavailable" | "error";
  installHint?: string | null;
  error?: string | null;
}

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function getLspLanguageId(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx < 0) return null;
  const ext = lower.slice(dotIdx);

  switch (ext) {
    case ".ts":
      return "typescript";
    case ".tsx":
      return "typescriptreact";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".jsx":
      return "javascriptreact";
    case ".py":
      return "python";
    case ".rs":
      return "rust";
    case ".go":
      return "go";
    case ".c":
    case ".h":
      return "c";
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return "cpp";
    case ".java":
      return "java";
    case ".html":
    case ".htm":
      return "html";
    case ".css":
      return "css";
    case ".json":
      return "json";
    default:
      return null;
  }
}

export function normalizeLspPath(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

export async function lspDidOpen(
  languageId: string,
  filePath: string,
  content: string
): Promise<LspServerStatus | null> {
  if (!isTauri()) return null;
  return invoke<LspServerStatus>("lsp_did_open", {
    languageId,
    filePath,
    content,
  });
}

export async function lspDidChange(
  filePath: string,
  content: string
): Promise<void> {
  if (!isTauri()) return;
  await invoke("lsp_did_change", { filePath, content });
}

export async function lspDidSave(
  filePath: string,
  content: string
): Promise<void> {
  if (!isTauri()) return;
  await invoke("lsp_did_save", { filePath, content });
}

export async function lspDidClose(filePath: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("lsp_did_close", { filePath });
}

export async function lspCompletion(
  filePath: string,
  line: number,
  character: number
): Promise<LspCompletionItem[]> {
  if (!isTauri()) return [];
  return invoke<LspCompletionItem[]>("lsp_completion", {
    filePath,
    line,
    character,
  });
}

export async function lspHover(
  filePath: string,
  line: number,
  character: number
): Promise<LspHoverResult | null> {
  if (!isTauri()) return null;
  return invoke<LspHoverResult | null>("lsp_hover", {
    filePath,
    line,
    character,
  });
}

export async function lspDefinition(
  filePath: string,
  line: number,
  character: number
): Promise<LspLocation[]> {
  if (!isTauri()) return [];
  return invoke<LspLocation[]>("lsp_definition", {
    filePath,
    line,
    character,
  });
}

export async function lspRestart(languageId: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("lsp_restart", { languageId });
}

export async function lspShutdownAll(): Promise<void> {
  if (!isTauri()) return;
  await invoke("lsp_shutdown_all");
}

export async function listenLspDiagnostics(
  handler: (event: LspDiagnosticsEvent) => void
): Promise<UnlistenFn> {
  if (!isTauri()) return () => {};
  return listen<LspDiagnosticsEvent>("lsp:diagnostics", (e) => {
    handler(e.payload);
  });
}
