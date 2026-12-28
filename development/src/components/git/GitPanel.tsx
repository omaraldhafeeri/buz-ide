import { useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { GitFileChange } from "@/lib/git";
import { useGitStore } from "@/store/gitStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

function statusColorClass(status: string): string {
  switch (status) {
    case "M":
      return "text-amber-400";
    case "A":
    case "?":
      return "text-emerald-400";
    case "D":
      return "text-red-400";
    case "R":
    case "C":
      return "text-sky-400";
    case "U":
      return "text-rose-400";
    default:
      return "text-muted-foreground";
  }
}

function statusDisplayLetter(status: string): string {
  return status === "?" ? "U" : status;
}

function splitFilePath(relPath: string): { fileName: string; dirName: string } {
  const idx = relPath.lastIndexOf("/");
  if (idx < 0) return { fileName: relPath, dirName: "" };
  return {
    fileName: relPath.slice(idx + 1),
    dirName: relPath.slice(0, idx),
  };
}

export function GitPanel() {
  const { rootPath, openFile, openGitDiffTab, reloadOpenFilesFromDisk } = useWorkspaceStore();
  const {
    status,
    branches,
    commits,
    commitMessage,
    loading,
    syncing,
    generatingMessage,
    error,
    notice,
    setCommitMessage,
    clearFeedback,
    refresh,
    initRepo,
    stageFile,
    stageAll,
    unstageFile,
    unstageAll,
    discardFile,
    commit,
    checkoutBranch,
    pull,
    push,
    fetch,
    suggestCommitMessage,
  } = useGitStore();

  const [stagedExpanded, setStagedExpanded] = useState(true);
  const [changesExpanded, setChangesExpanded] = useState(true);
  const [commitsExpanded, setCommitsExpanded] = useState(true);
  const [newBranchName, setNewBranchName] = useState("");
  const [confirmDiscardPath, setConfirmDiscardPath] = useState<string | null>(null);

  useEffect(() => {
    if (rootPath) {
      void refresh();
    }
  }, [rootPath, refresh]);

  const openFullWorkspaceFile = (relPath: string) => {
    const baseRoot = status?.repoRoot || rootPath;
    if (!baseRoot) return;
    const sep = baseRoot.includes("\\") ? "\\" : "/";
    const joined = `${baseRoot.replace(/[\\/]+$/, "")}${sep}${relPath.replace(/\//g, sep)}`;
    void openFile(joined);
  };

  if (!rootPath) {
    return (
      <div className="flex h-full flex-col bg-background p-4 text-xs text-muted-foreground select-none">
        <div className="mb-3 text-[11px] font-semibold tracking-wider uppercase text-muted-foreground">
          Source Control
        </div>
        <p className="leading-relaxed">
          Open a workspace folder to view Git changes, diffs, and branches.
        </p>
      </div>
    );
  }

  if (status && !status.gitAvailable) {
    return (
      <div className="flex h-full flex-col bg-background select-none">
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border/60 px-3">
          <span className="text-[11px] font-semibold tracking-wider uppercase text-muted-foreground">
            Source Control
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            title="Refresh"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
        <div className="p-4 text-xs text-muted-foreground">
          <p className="leading-relaxed">
            Git was not detected in your system PATH. Install Git and click refresh.
          </p>
        </div>
      </div>
    );
  }

  if (status && !status.isRepo) {
    return (
      <div className="flex h-full flex-col bg-background select-none">
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-border/60 px-3">
          <span className="text-[11px] font-semibold tracking-wider uppercase text-muted-foreground">
            Source Control
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            title="Refresh"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
        <div className="flex flex-col gap-3 p-4 text-xs text-muted-foreground">
          <p className="leading-relaxed">
            The currently open folder is not a Git repository yet.
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="h-8 w-full gap-1.5 text-xs"
            onClick={() => void initRepo()}
          >
            <GitBranch className="h-3.5 w-3.5" />
            Initialize Repository
          </Button>
        </div>
      </div>
    );
  }

  const staged = status?.staged ?? [];
  const unstaged = status?.unstaged ?? [];
  const totalChanges = staged.length + unstaged.length;

  const renderChangeRow = (item: GitFileChange) => {
    const { fileName, dirName } = splitFilePath(item.path);
    const isConfirmingDiscard =
      !item.staged && confirmDiscardPath === item.path;

    return (
      <div
        key={`${item.staged ? "S" : "U"}:${item.path}`}
        className="group flex items-center justify-between gap-1 rounded px-2 py-1 text-xs hover:bg-accent/70"
      >
        <button
          type="button"
          onClick={() => openGitDiffTab(item.path, item.staged)}
          title={
            item.origPath
              ? `${item.origPath} → ${item.path} — Click to view diff`
              : `${item.path} — Click to view diff`
          }
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <FileTypeIcon fileName={fileName} className="h-3.5 w-3.5 shrink-0" />
          <span
            className={`truncate ${
              item.status === "D"
                ? "text-red-400/80 line-through"
                : "text-foreground"
            }`}
          >
            {fileName}
          </span>
          {dirName && (
            <span className="truncate text-[10px] text-muted-foreground/70">
              {dirName}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {isConfirmingDiscard ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setConfirmDiscardPath(null);
                  void discardFile(item.path, item.status === "?").then(() =>
                    reloadOpenFilesFromDisk()
                  );
                }}
                className="rounded bg-destructive/90 px-1.5 py-0.5 text-[10px] font-medium text-destructive-foreground hover:bg-destructive"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscardPath(null)}
                className="rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-muted"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <div className="hidden items-center gap-0.5 group-hover:flex">
                {item.status !== "D" && (
                  <button
                    type="button"
                    onClick={() => openFullWorkspaceFile(item.path)}
                    title="Open File"
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <FileCode2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {!item.staged && (
                  <button
                    type="button"
                    onClick={() => setConfirmDiscardPath(item.path)}
                    title={
                      item.status === "?"
                        ? "Delete Untracked File"
                        : "Discard Changes"
                    }
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                )}
                {item.staged ? (
                  <button
                    type="button"
                    onClick={() => void unstageFile(item.path, item.origPath)}
                    title="Unstage Changes"
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void stageFile(item.path)}
                    title="Stage Changes"
                    className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <span
                className={`w-4 text-center font-mono text-[11px] font-semibold ${statusColorClass(
                  item.status
                )}`}
                title={`Status: ${item.status}`}
              >
                {statusDisplayLetter(item.status)}
              </span>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background select-none">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border/60 px-3">
        <span className="min-w-0 truncate text-[11px] font-semibold tracking-wider uppercase text-muted-foreground">
          Source Control
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            disabled={syncing}
            onClick={() => void pull().then(() => reloadOpenFilesFromDisk())}
            title="Pull"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <ArrowDownToLine className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => void push()}
            title="Push"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <ArrowUpFromLine className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={loading || syncing}
            onClick={() => {
              if (status?.upstream) {
                void fetch().then(() => refresh());
              } else {
                void refresh();
              }
            }}
            title={status?.upstream ? "Fetch & Refresh" : "Refresh Status"}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading || syncing ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* Branch Selector + Ahead/Behind */}
      <div className="flex items-center justify-between border-b border-border/60 px-2.5 py-1.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              <GitBranch className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="truncate">{status?.branch || "main"}</span>
              <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {branches.map((b) => (
              <DropdownMenuItem
                key={b.name}
                onClick={() => {
                  if (!b.isCurrent) void checkoutBranch(b.name, false).then(() => reloadOpenFilesFromDisk());
                }}
                className="flex items-center justify-between text-xs"
              >
                <span className="truncate">{b.name}</span>
                {b.isCurrent && <Check className="h-3.5 w-3.5 text-emerald-400" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <div
              className="flex items-center gap-1 p-1.5"
              onKeyDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newBranchName.trim()) {
                    const name = newBranchName.trim();
                    setNewBranchName("");
                    void checkoutBranch(name, true).then(() => reloadOpenFilesFromDisk());
                  }
                }}
                placeholder="New branch..."
                className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs outline-none focus:border-ring"
              />
              <Button
                size="sm"
                variant="secondary"
                className="h-6 px-2 text-[11px]"
                disabled={!newBranchName.trim()}
                onClick={() => {
                  const name = newBranchName.trim();
                  setNewBranchName("");
                  void checkoutBranch(name, true).then(() => reloadOpenFilesFromDisk());
                }}
              >
                Create
              </Button>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        {status && (status.ahead > 0 || status.behind > 0) && (
          <span className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
            {status.ahead > 0 && (
              <span className="text-emerald-400">↑{status.ahead}</span>
            )}
            {status.behind > 0 && (
              <span className="text-amber-400">↓{status.behind}</span>
            )}
          </span>
        )}
      </div>

      {/* Commit Composer */}
      <div className="flex flex-col gap-1.5 border-b border-border/60 p-2.5">
        <div className="relative">
          <textarea
            rows={2}
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void commit();
              }
            }}
            placeholder="Message (Ctrl+Enter to commit)"
            className="w-full resize-none rounded-md border border-border bg-card/60 px-2.5 py-1.5 pe-8 text-xs text-foreground outline-none placeholder:text-muted-foreground focus:border-ring"
          />
          <button
            type="button"
            disabled={generatingMessage || totalChanges === 0}
            onClick={() => void suggestCommitMessage()}
            title="Generate Commit Message with AI"
            className="absolute end-1.5 top-1.5 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
          >
            {generatingMessage ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <Button
          size="sm"
          className="h-7 w-full gap-1.5 text-xs"
          disabled={syncing || !commitMessage.trim() || totalChanges === 0}
          onClick={() => void commit()}
        >
          <Check className="h-3.5 w-3.5" />
          <span>
            {staged.length > 0
              ? `Commit (${staged.length} staged)`
              : "Commit All Changes"}
          </span>
        </Button>

        {error && (
          <div className="flex items-start justify-between gap-1 rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
            <span className="break-words">{error}</span>
            <button
              type="button"
              onClick={clearFeedback}
              className="shrink-0 text-[10px] underline"
            >
              ×
            </button>
          </div>
        )}
        {notice && !error && (
          <div className="flex items-center justify-between gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-400">
            <span className="truncate">{notice}</span>
            <button
              type="button"
              onClick={clearFeedback}
              className="shrink-0 text-[10px] underline"
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Changes & Recent Commits */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex flex-col gap-1 p-1.5">
          {/* Staged Changes */}
          {staged.length > 0 && (
            <div>
              <div className="group flex items-center justify-between rounded px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:bg-accent/40">
                <button
                  type="button"
                  onClick={() => setStagedExpanded((v) => !v)}
                  className="flex min-w-0 items-center gap-1"
                >
                  {stagedExpanded ? (
                    <ChevronDown className="h-3 w-3 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">Staged Changes</span>
                  <span className="ms-1 shrink-0 rounded-full bg-secondary px-1.5 py-0 text-[10px] text-foreground">
                    {staged.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void unstageAll()}
                  title="Unstage All Changes"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
              </div>
              {stagedExpanded && (
                <div className="mt-0.5 flex flex-col gap-0.5">
                  {staged.map(renderChangeRow)}
                </div>
              )}
            </div>
          )}

          {/* Unstaged Changes */}
          <div>
            <div className="group flex items-center justify-between rounded px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:bg-accent/40">
              <button
                type="button"
                onClick={() => setChangesExpanded((v) => !v)}
                className="flex items-center gap-1"
              >
                {changesExpanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>Changes</span>
                <span className="ms-1 rounded-full bg-secondary px-1.5 py-0 text-[10px] text-foreground">
                  {unstaged.length}
                </span>
              </button>
              {unstaged.length > 0 && (
                <button
                  type="button"
                  onClick={() => void stageAll()}
                  title="Stage All Changes"
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {changesExpanded && (
              <div className="mt-0.5 flex flex-col gap-0.5">
                {unstaged.length === 0 ? (
                  <div className="px-3 py-2 text-[11px] text-muted-foreground/70">
                    Working tree clean.
                  </div>
                ) : (
                  unstaged.map(renderChangeRow)
                )}
              </div>
            )}
          </div>

          {/* Recent Commits */}
          {commits.length > 0 && (
            <div className="mt-2 border-t border-border/50 pt-1.5">
              <button
                type="button"
                onClick={() => setCommitsExpanded((v) => !v)}
                className="flex w-full items-center gap-1 rounded px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:bg-accent/40"
              >
                {commitsExpanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>Recent Commits</span>
              </button>
              {commitsExpanded && (
                <div className="mt-0.5 flex flex-col gap-0.5 px-1">
                  {commits.map((c) => (
                    <div
                      key={c.hash}
                      title={`${c.shortHash} • ${c.author} • ${c.relativeDate}\n${c.subject}`}
                      className="flex items-start gap-1.5 rounded px-1.5 py-1 text-[11px] hover:bg-accent/50"
                    >
                      <GitCommitHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-foreground/90">
                          {c.subject}
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
                          <span className="text-sky-400/90">{c.shortHash}</span>
                          <span>·</span>
                          <span className="truncate">{c.relativeDate}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
