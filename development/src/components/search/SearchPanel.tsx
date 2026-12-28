import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Search, X } from "lucide-react";
import {
  SearchFileResult,
  WorkspaceSearchResult,
  searchWorkspaceFiles,
} from "@/lib/workspace";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceStore } from "@/store/workspaceStore";

function basename(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || p;
}

function parentRelDir(rel: string): string {
  const idx = rel.lastIndexOf("/");
  return idx > 0 ? rel.slice(0, idx) : "";
}

function HighlightedPreview({
  preview,
  column,
  matchLen,
}: {
  preview: string;
  column: number;
  matchLen: number;
}) {
  const startIdx = Math.max(0, column - 1);
  const leadingTrim = preview.length - preview.trimStart().length;
  const trimmed = preview.trimStart();
  const adjStart = Math.max(0, startIdx - leadingTrim);
  const adjEnd = Math.min(trimmed.length, adjStart + Math.max(1, matchLen));

  if (adjStart >= trimmed.length) {
    return <span className="truncate font-mono text-[11px]">{trimmed}</span>;
  }

  return (
    <span className="truncate font-mono text-[11px]">
      {trimmed.slice(0, adjStart)}
      <mark className="rounded-sm bg-amber-500/30 px-0.5 text-amber-200">
        {trimmed.slice(adjStart, adjEnd)}
      </mark>
      {trimmed.slice(adjEnd)}
    </span>
  );
}

export function SearchPanel() {
  const { rootPath, focusSearchInputNonce, openFileAtLocation } =
    useWorkspaceStore();

  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WorkspaceSearchResult | null>(null);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [focusSearchInputNonce]);

  const runSearch = useCallback(
    async (q: string, cs: boolean, ww: boolean) => {
      if (!rootPath || !q.trim()) {
        setResult(null);
        setError(null);
        setLoading(false);
        return;
      }

      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await searchWorkspaceFiles(q, cs, ww);
        if (seq !== requestSeqRef.current) return;
        setResult(res);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [rootPath]
  );

  useEffect(() => {
    if (!query.trim()) {
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }
    const timer = setTimeout(() => {
      void runSearch(query, caseSensitive, wholeWord);
    }, 220);
    return () => clearTimeout(timer);
  }, [query, caseSensitive, wholeWord, runSearch]);

  const toggleCollapse = (path: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-card/30 select-none">
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Search
        </span>
        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>

      {/* Search Input & Options */}
      <div className="shrink-0 space-y-2 border-b border-border p-2.5">
        <div className="flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 focus-within:border-primary/60">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                void runSearch(query, caseSensitive, wholeWord);
              }
            }}
            disabled={!rootPath}
            placeholder={rootPath ? "Search in files..." : "Open a folder first..."}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-50"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
              aria-label="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setCaseSensitive((v) => !v)}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                    caseSensitive
                      ? "border-primary/60 bg-secondary text-foreground"
                      : "border-border/70 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Aa
                </button>
              </TooltipTrigger>
              <TooltipContent>Match Case</TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setWholeWord((v) => !v)}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                    wholeWord
                      ? "border-primary/60 bg-secondary text-foreground"
                      : "border-border/70 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  ab
                </button>
              </TooltipTrigger>
              <TooltipContent>Match Whole Word</TooltipContent>
            </Tooltip>
          </div>

          {result && (
            <span className="text-[10px] text-muted-foreground">
              {result.totalMatches}
              {result.truncated ? "+" : ""} in {result.files.length}{" "}
              {result.files.length === 1 ? "file" : "files"}
            </span>
          )}
        </div>
      </div>

      {/* Results List */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-1.5">
          {!rootPath ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              Open a workspace folder to search across files.
            </div>
          ) : error ? (
            <div className="rounded-md bg-destructive/15 px-2.5 py-2 text-xs text-destructive-foreground">
              {error}
            </div>
          ) : !query.trim() ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              Type to search across all project files (Ctrl+Shift+F).
            </div>
          ) : result && result.files.length === 0 && !loading ? (
            <div className="px-2 py-6 text-center text-xs text-muted-foreground">
              No results found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            result?.files.map((file: SearchFileResult) => {
              const collapsed = Boolean(collapsedFiles[file.path]);
              const fileName = basename(file.relativePath);
              const dir = parentRelDir(file.relativePath);
              return (
                <div key={file.path} className="mb-1">
                  <button
                    type="button"
                    onClick={() => toggleCollapse(file.path)}
                    className="flex w-full items-center justify-between gap-1.5 rounded px-1.5 py-1 text-left text-xs hover:bg-secondary/60"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      {collapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <FileTypeIcon fileName={fileName} className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate font-medium text-foreground">
                        {fileName}
                      </span>
                      {dir && (
                        <span className="truncate text-[10px] text-muted-foreground">
                          {dir}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                      {file.matches.length}
                    </span>
                  </button>

                  {!collapsed && (
                    <div className="mt-0.5 space-y-0.5 pl-4">
                      {file.matches.map((m, idx) => (
                        <button
                          key={`${file.path}:${m.line}:${m.column}:${idx}`}
                          type="button"
                          onClick={() =>
                            void openFileAtLocation(file.path, m.line, m.column)
                          }
                          className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                        >
                          <span className="w-7 shrink-0 text-right font-mono text-[10px] text-muted-foreground/80">
                            {m.line}
                          </span>
                          <HighlightedPreview
                            preview={m.preview}
                            column={m.column}
                            matchLen={m.matchLen}
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
