import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  GitFork,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { toSafeRelativeWorkspacePath } from "@/lib/workspace";

const TOKEN_BUDGET_OPTIONS = [800, 1200, 2000] as const;

export function SmartContextModal() {
  const {
    status,
    enabled,
    tokenBudget,
    stats,
    lastContext,
    inspectorOpen,
    error,
    setEnabled,
    setTokenBudget,
    setInspectorOpen,
    rebuildIndex,
    queryContext,
  } = useRepoIndexStore();

  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);

  const [testQuery, setTestQuery] = useState("");
  const [querying, setQuerying] = useState(false);

  useEffect(() => {
    if (!inspectorOpen || !rootPath) return;
    if (!stats) {
      void rebuildIndex();
    }
    if (!lastContext) {
      const activeTab = openTabs.find((t) => t.id === activeTabId && t.kind !== "extension");
      const activeRel = activeTab
        ? toSafeRelativeWorkspacePath(activeTab.path, rootPath)
        : null;
      const openRels = openTabs
        .filter((t) => t.kind !== "extension")
        .map((t) => toSafeRelativeWorkspacePath(t.path, rootPath))
        .filter((p): p is string => Boolean(p));
      void queryContext("", activeRel, openRels);
    }
  }, [inspectorOpen, rootPath]);

  useEffect(() => {
    if (!inspectorOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setInspectorOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectorOpen, setInspectorOpen]);

  if (!inspectorOpen) return null;

  const runLiveQuery = async (q: string) => {
    setQuerying(true);
    try {
      const activeTab = openTabs.find((t) => t.id === activeTabId && t.kind !== "extension");
      const activeRel = activeTab
        ? toSafeRelativeWorkspacePath(activeTab.path, rootPath)
        : null;
      const openRels = openTabs
        .filter((t) => t.kind !== "extension")
        .map((t) => toSafeRelativeWorkspacePath(t.path, rootPath))
        .filter((p): p is string => Boolean(p));
      await queryContext(q, activeRel, openRels);
    } finally {
      setQuerying(false);
    }
  };

  const rankedFiles = lastContext?.rankedFiles ?? stats?.topFiles ?? [];

  return (
    <div
      data-testid="smart-context-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[1px]"
      onClick={() => setInspectorOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Smart Context & Repo Map Inspector"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <GitFork className="h-4 w-4 text-primary" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">
                Smart Context &amp; Repo Map v2.0
              </h2>
              <p className="text-[11px] text-muted-foreground">
                Local-first Personalized PageRank + BM25 symbol graph · zero cloud upload
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="smart-context-reindex-btn"
              onClick={() => void rebuildIndex().then(() => runLiveQuery(testQuery))}
              disabled={status === "indexing"}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/80 disabled:opacity-50"
            >
              {status === "indexing" ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshCw className="h-3 w-3" />
              )}
              <span>Re-index</span>
            </button>
            <button
              type="button"
              data-testid="smart-context-close-btn"
              aria-label="Close"
              onClick={() => setInspectorOpen(false)}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {/* Index Stats Row */}
          <div className="grid grid-cols-4 gap-2">
            <div className="rounded-lg border border-border bg-secondary/35 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Indexed Files
              </div>
              <div
                data-testid="smart-context-files-count"
                className="mt-0.5 text-base font-semibold text-foreground"
              >
                {stats?.totalFiles ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-secondary/35 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Symbols
              </div>
              <div className="mt-0.5 text-base font-semibold text-foreground">
                {stats?.totalSymbols ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-secondary/35 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Graph Edges
              </div>
              <div className="mt-0.5 text-base font-semibold text-foreground">
                {stats?.totalEdges ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-secondary/35 p-2.5">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Index Speed
              </div>
              <div className="mt-0.5 text-base font-semibold text-foreground">
                {stats ? `${stats.durationMs}ms` : "—"}
              </div>
            </div>
          </div>

          {/* Controls: Auto-Inject Toggle + Token Budget */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-secondary/20 px-3 py-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
              <input
                type="checkbox"
                data-testid="smart-context-toggle"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border accent-primary"
              />
              <span>Auto-inject ranked Repo Map into Agent &amp; Mentor turns</span>
            </label>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Token Budget:</span>
              {TOKEN_BUDGET_OPTIONS.map((b) => (
                <button
                  key={b}
                  type="button"
                  data-testid={`smart-context-budget-${b}`}
                  onClick={() => {
                    setTokenBudget(b);
                    void runLiveQuery(testQuery);
                  }}
                  className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    tokenBudget === b
                      ? "bg-primary text-primary-foreground"
                      : "border border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {b} tok
                </button>
              ))}
            </div>
          </div>

          {/* Live Query Simulator */}
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  data-testid="smart-context-query-input"
                  value={testQuery}
                  onChange={(e) => setTestQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runLiveQuery(testQuery);
                  }}
                  placeholder="Test a query or symbol (e.g. compute_sum, auth, theme)..."
                  className="h-8 w-full rounded-md border border-input bg-background ps-8 pe-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
              <button
                type="button"
                data-testid="smart-context-query-btn"
                onClick={() => void runLiveQuery(testQuery)}
                disabled={querying}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Rank</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
              {error}
            </div>
          )}

          {/* Ranked Files Table */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              <span>Top Ranked Files (PageRank + BM25)</span>
              {lastContext && (
                <span className="inline-flex items-center gap-1 font-normal normal-case text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>
                    ~{lastContext.estimatedTokens} / {lastContext.tokenBudget} tokens fitted
                  </span>
                </span>
              )}
            </div>
            <div className="divide-y divide-border rounded-lg border border-border bg-background/70">
              {rankedFiles.length === 0 ? (
                <div className="px-3 py-4 text-center text-muted-foreground">
                  No source files indexed yet.
                </div>
              ) : (
                rankedFiles.slice(0, 8).map((f) => (
                  <div
                    key={f.path}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-mono font-medium text-foreground">
                          {f.path}
                        </span>
                        <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {f.language}
                        </span>
                      </div>
                      {f.topSymbols.length > 0 && (
                        <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                          Symbols: {f.topSymbols.join(", ")}
                        </div>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-right">
                      <span className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {f.reason}
                      </span>
                      <span className="w-12 font-mono font-semibold text-primary">
                        {(f.score * 100).toFixed(0)}%
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Token-Budgeted Repo Map Preview */}
          {lastContext && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <Cpu className="h-3.5 w-3.5" />
                <span>Rendered Repo Map Snapshot (Injected into Prompt)</span>
              </div>
              <pre
                data-testid="smart-context-map-preview"
                className="max-h-44 overflow-auto rounded-lg border border-border bg-secondary/30 p-3 font-mono text-[11px] leading-relaxed text-foreground"
              >
                {lastContext.repoMapText}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
