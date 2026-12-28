import { invoke } from "@tauri-apps/api/core";

export interface GitFileChange {
  path: string;
  origPath?: string | null;
  status: string; // "M" | "A" | "D" | "R" | "C" | "U" | "?"
  staged: boolean;
}

export interface GitStatusResult {
  gitAvailable: boolean;
  isRepo: boolean;
  repoRoot?: string | null;
  branch: string;
  upstream?: string | null;
  ahead: number;
  behind: number;
  staged: GitFileChange[];
  unstaged: GitFileChange[];
}

export interface GitBranchInfo {
  name: string;
  isCurrent: boolean;
}

export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  author: string;
  relativeDate: string;
  subject: string;
}

export interface GitDiffResult {
  path: string;
  staged: boolean;
  diff: string;
  isBinary: boolean;
  additions: number;
  deletions: number;
}

export interface ParsedDiffLine {
  kind: "hunk" | "add" | "del" | "context" | "meta";
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export function parseUnifiedDiff(raw: string): ParsedDiffLine[] {
  if (!raw.trim()) return [];
  const lines = raw.replace(/\r?\n$/, "").split(/\r?\n/);
  const out: ParsedDiffLine[] = [];
  let oldNum = 0;
  let newNum = 0;
  const hunkRe = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

  for (const line of lines) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode") ||
      line.startsWith("old mode ") ||
      line.startsWith("new mode ") ||
      line.startsWith("similarity index ") ||
      line.startsWith("dissimilarity index ") ||
      line.startsWith("rename from ") ||
      line.startsWith("rename to ") ||
      line.startsWith("copy from ") ||
      line.startsWith("copy to ")
    ) {
      continue;
    }
    const hunkMatch = hunkRe.exec(line);
    if (hunkMatch) {
      oldNum = parseInt(hunkMatch[1], 10);
      newNum = parseInt(hunkMatch[2], 10);
      out.push({ kind: "hunk", oldLine: null, newLine: null, text: line });
      continue;
    }
    if (line.startsWith("+")) {
      out.push({
        kind: "add",
        oldLine: null,
        newLine: newNum++,
        text: line.slice(1),
      });
    } else if (line.startsWith("-")) {
      out.push({
        kind: "del",
        oldLine: oldNum++,
        newLine: null,
        text: line.slice(1),
      });
    } else if (
      line.startsWith("\\ No newline") ||
      line.startsWith("... [")
    ) {
      out.push({ kind: "meta", oldLine: null, newLine: null, text: line });
    } else if (line.length > 0 || out.length > 0) {
      out.push({
        kind: "context",
        oldLine: oldNum > 0 ? oldNum++ : null,
        newLine: newNum > 0 ? newNum++ : null,
        text: line.startsWith(" ") ? line.slice(1) : line,
      });
    }
  }
  return out;
}

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function fetchGitStatus(): Promise<GitStatusResult | null> {
  if (!isTauri()) return null;
  return invoke<GitStatusResult>("git_status");
}

export async function runGitInit(): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_init");
}

export async function fetchGitDiff(
  path: string,
  staged: boolean
): Promise<GitDiffResult | null> {
  if (!isTauri()) return null;
  return invoke<GitDiffResult>("git_diff", { path, staged });
}

export async function runGitStage(paths: string[]): Promise<void> {
  if (!isTauri()) return;
  await invoke("git_stage", { paths });
}

export async function runGitStageAll(): Promise<void> {
  if (!isTauri()) return;
  await invoke("git_stage_all");
}

export async function runGitUnstage(paths: string[]): Promise<void> {
  if (!isTauri()) return;
  await invoke("git_unstage", { paths });
}

export async function runGitUnstageAll(): Promise<void> {
  if (!isTauri()) return;
  await invoke("git_unstage_all");
}

export async function runGitDiscard(
  path: string,
  untracked: boolean
): Promise<void> {
  if (!isTauri()) return;
  await invoke("git_discard", { path, untracked });
}

export async function runGitCommit(message: string): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_commit", { message });
}

export async function fetchGitBranches(): Promise<GitBranchInfo[]> {
  if (!isTauri()) return [];
  return invoke<GitBranchInfo[]>("git_branches");
}

export async function runGitCheckout(
  branch: string,
  create: boolean
): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_checkout", { branch, create });
}

export async function runGitPull(): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_pull");
}

export async function runGitPush(): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_push");
}

export async function runGitFetch(): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_fetch");
}

export async function fetchGitLog(limit = 15): Promise<GitCommitEntry[]> {
  if (!isTauri()) return [];
  return invoke<GitCommitEntry[]>("git_log", { limit });
}

export async function generateAiCommitMessage(): Promise<string> {
  if (!isTauri()) return "";
  return invoke<string>("git_generate_commit_message");
}
