import { useCallback, useEffect, useMemo, useState } from "react";
import { FileCode2, Minus, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import {
  fetchGitDiff,
  GitDiffResult,
  parseUnifiedDiff,
} from "@/lib/git";
import { useGitStore } from "@/store/gitStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

interface GitDiffTabProps {
  relPath: string;
  staged: boolean;
}

export function GitDiffTab({ relPath, staged }: GitDiffTabProps) {
  const { rootPath, openFile, openGitDiffTab, closeTab } = useWorkspaceStore();
  const { status: gitStatus, stageFile, unstageFile } = useGitStore();

  const [diffResult, setDiffResult] = useState<GitDiffResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDiff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchGitDiff(relPath, staged);
      setDiffResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [relPath, staged]);

  useEffect(() => {
    void loadDiff();
  }, [loadDiff, gitStatus]);

  const parsedLines = useMemo(
    () => parseUnifiedDiff(diffResult?.diff ?? ""),
    [diffResult?.diff]
  );

  const fileName = relPath.split("/").pop() ?? relPath;

  const isDeletedFile = useMemo(() => {
    const list = staged ? gitStatus?.staged : gitStatus?.unstaged;
    return Boolean(list?.some((f) => f.path === relPath && f.status === "D"));
  }, [gitStatus, relPath, staged]);

  const handleOpenFile = () => {
    const baseRoot = gitStatus?.repoRoot || rootPath;
    if (!baseRoot || isDeletedFile) return;
    const sep = baseRoot.includes("\\") ? "\\" : "/";
    const joined = `${baseRoot.replace(/[\\/]+$/, "")}${sep}${relPath.replace(/\//g, sep)}`;
    void openFile(joined);
  };

  const handleToggleStage = async () => {
    const currentTabId = `git-diff:${staged ? "staged" : "unstaged"}:${relPath}`;
    if (staged) {
      await unstageFile(relPath);
      closeTab(currentTabId);
      openGitDiffTab(relPath, false);
    } else {
      await stageFile(relPath);
      closeTab(currentTabId);
      openGitDiffTab(relPath, true);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background">
      {/* Diff Header */}
      <div className="buz-diff-header flex h-10 min-w-0 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border/60 bg-card/40 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileTypeIcon fileName={fileName} className="h-4 w-4 shrink-0" />
          <span className="truncate font-mono text-xs text-foreground" title={relPath}>
            {relPath}
          </span>
          <span
            className={`buz-diff-badge shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
              staged
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-amber-500/15 text-amber-400"
            }`}
          >
            {staged ? "Staged" : "Working Tree"}
          </span>
          {diffResult && !diffResult.isBinary && (
            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px]">
              <span className="text-emerald-400">+{diffResult.additions}</span>
              <span className="text-red-400">-{diffResult.deletions}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            className="h-7 shrink-0 gap-1 px-2 text-xs"
            onClick={() => void handleToggleStage()}
            title={staged ? "Unstage" : "Stage"}
          >
            {staged ? (
              <>
                <Minus className="h-3.5 w-3.5" />
                <span className="buz-diff-action-label">Unstage</span>
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                <span className="buz-diff-action-label">Stage</span>
              </>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 gap-1 px-2 text-xs"
            disabled={isDeletedFile}
            onClick={handleOpenFile}
            title="Open File"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span className="buz-diff-action-label">Open File</span>
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 shrink-0"
            onClick={() => void loadDiff()}
            title="Refresh Diff"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Diff Body */}
      <div className="flex-1 overflow-auto font-mono text-[12.5px] leading-relaxed">
        {loading && !diffResult ? (
          <div className="p-6 text-xs text-muted-foreground">Loading diff...</div>
        ) : error ? (
          <div className="p-6 text-xs text-destructive">{error}</div>
        ) : diffResult?.isBinary ? (
          <div className="p-6 text-xs text-muted-foreground">
            Binary file changed — text diff preview is unavailable.
          </div>
        ) : parsedLines.length === 0 ? (
          <div className="p-6 text-xs text-muted-foreground">
            No textual differences in this view.
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {parsedLines.map((line, idx) => {
                if (line.kind === "hunk") {
                  return (
                    <tr
                      key={idx}
                      className="border-y border-border/40 bg-sky-500/10 text-sky-300"
                    >
                      <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] opacity-60">
                        ···
                      </td>
                      <td className="w-10 select-none px-2 py-0.5 text-right text-[11px] opacity-60">
                        ···
                      </td>
                      <td className="px-3 py-0.5 text-[11px]">{line.text}</td>
                    </tr>
                  );
                }

                const rowClass =
                  line.kind === "add"
                    ? "bg-emerald-500/10 text-emerald-200"
                    : line.kind === "del"
                      ? "bg-red-500/10 text-red-200"
                      : line.kind === "meta"
                        ? "text-muted-foreground italic"
                        : "text-foreground/85";

                const marker =
                  line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";

                return (
                  <tr key={idx} className={rowClass}>
                    <td className="w-10 select-none border-r border-border/30 px-2 text-right text-[11px] text-muted-foreground/60">
                      {line.oldLine ?? ""}
                    </td>
                    <td className="w-10 select-none border-r border-border/30 px-2 text-right text-[11px] text-muted-foreground/60">
                      {line.newLine ?? ""}
                    </td>
                    <td className="whitespace-pre px-3">
                      <span
                        className={`mr-2 inline-block w-3 select-none font-semibold ${
                          line.kind === "add"
                            ? "text-emerald-400"
                            : line.kind === "del"
                              ? "text-red-400"
                              : "text-transparent"
                        }`}
                      >
                        {marker}
                      </span>
                      {line.text}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
