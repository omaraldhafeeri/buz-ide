import { useEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { FileNode, toSafeRelativeWorkspacePath } from "@/lib/workspace";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { useWorkspaceStore } from "@/store/workspaceStore";

interface FlatFileItem {
  name: string;
  path: string;
  relativePath: string;
  parentDir: string;
}

function flattenFiles(nodes: FileNode[], rootPath: string | null): FlatFileItem[] {
  const out: FlatFileItem[] = [];
  const walk = (list: FileNode[]) => {
    for (const node of list) {
      if (node.is_dir) {
        if (node.children) walk(node.children);
      } else {
        const rel = toSafeRelativeWorkspacePath(node.path, rootPath) ?? node.name;
        const slashIdx = rel.lastIndexOf("/");
        const parentDir = slashIdx > 0 ? rel.slice(0, slashIdx) : "";
        out.push({
          name: node.name,
          path: node.path,
          relativePath: rel,
          parentDir,
        });
      }
    }
  };
  walk(nodes);
  return out;
}

function scoreMatch(item: FlatFileItem, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  const nameLower = item.name.toLowerCase();
  const relLower = item.relativePath.toLowerCase();

  if (nameLower === q) return 1000;
  if (nameLower.startsWith(q)) return 800 - nameLower.length;
  const nameIdx = nameLower.indexOf(q);
  if (nameIdx >= 0) return 600 - nameIdx * 2 - nameLower.length;

  const relIdx = relLower.indexOf(q);
  if (relIdx >= 0) return 400 - relIdx - relLower.length * 0.2;

  // Subsequence fuzzy match on relative path
  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let i = 0; i < relLower.length && qi < q.length; i++) {
    if (relLower[i] === q[qi]) {
      qi++;
      consecutive++;
      score += 10 + consecutive * 4;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : 0;
}

export function QuickOpenModal() {
  const {
    quickOpenOpen,
    closeQuickOpen,
    fileTree,
    rootPath,
    openTabs,
    openFile,
  } = useWorkspaceStore();

  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const allFiles = useMemo(
    () => flattenFiles(fileTree, rootPath),
    [fileTree, rootPath]
  );

  const openPathSet = useMemo(() => {
    const s = new Set<string>();
    for (const t of openTabs) {
      if (t.path) s.add(t.path);
    }
    return s;
  }, [openTabs]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) {
      const sorted = [...allFiles].sort((a, b) => {
        const aOpen = openPathSet.has(a.path) ? 1 : 0;
        const bOpen = openPathSet.has(b.path) ? 1 : 0;
        if (aOpen !== bOpen) return bOpen - aOpen;
        return a.relativePath.localeCompare(b.relativePath);
      });
      return sorted.slice(0, 60);
    }

    return allFiles
      .map((item) => ({ item, score: scoreMatch(item, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.item);
  }, [allFiles, openPathSet, query]);

  useEffect(() => {
    if (quickOpenOpen) {
      setQuery("");
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [quickOpenOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  if (!quickOpenOpen) return null;

  const handleSelect = (filePath: string) => {
    closeQuickOpen();
    void openFile(filePath);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeQuickOpen();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (results.length > 0 ? (i + 1) % results.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) =>
        results.length > 0 ? (i - 1 + results.length) % results.length : 0
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = results[selectedIndex];
      if (target) handleSelect(target.path);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-16 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeQuickOpen();
      }}
    >
      <div
        role="dialog"
        aria-label="Quick Open"
        className="flex w-full max-w-xl flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl"
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              rootPath
                ? "Search files by name (Ctrl+P)..."
                : "Open a workspace folder to search files..."
            }
            className="w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <kbd className="rounded border border-border bg-secondary/50 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-1">
          {!rootPath ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No workspace folder open.
            </div>
          ) : results.length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-muted-foreground">
              No matching files found.
            </div>
          ) : (
            results.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isOpen = openPathSet.has(item.path);
              return (
                <button
                  key={item.path}
                  ref={isSelected ? activeItemRef : null}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => handleSelect(item.path)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    isSelected
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <FileTypeIcon fileName={item.name} className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate font-medium text-foreground">
                      {item.name}
                    </span>
                    {item.parentDir && (
                      <span className="truncate text-[11px] text-muted-foreground">
                        {item.parentDir}
                      </span>
                    )}
                  </span>
                  {isOpen && (
                    <span className="shrink-0 rounded bg-secondary/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      Open
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
