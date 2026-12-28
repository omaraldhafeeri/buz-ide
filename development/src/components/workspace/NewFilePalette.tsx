import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, FolderOpen, CornerDownLeft, Search, X } from "lucide-react";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { Button } from "@/components/ui/button";
import { useWorkspaceStore } from "@/store/workspaceStore";

export interface FileTypeOption {
  id: string;
  label: string;
  ext: string;
  badge: string;
  keywords: string[];
}

export const NEW_FILE_TYPES: FileTypeOption[] = [
  { id: "java", label: "Java", ext: ".java", badge: ".java", keywords: ["java", "jvm", "class"] },
  { id: "c", label: "C", ext: ".c", badge: ".c", keywords: ["c", "gcc", "clang", "header"] },
  { id: "cpp", label: "C++", ext: ".cpp", badge: ".cpp", keywords: ["cpp", "c++", "cxx", "cc", "g++"] },
  { id: "python", label: "Python", ext: ".py", badge: ".py", keywords: ["python", "py", "py3"] },
  { id: "go", label: "Go", ext: ".go", badge: ".go", keywords: ["go", "golang"] },
  { id: "rust", label: "Rust", ext: ".rs", badge: ".rs", keywords: ["rust", "rs", "cargo"] },
  { id: "js", label: "JavaScript", ext: ".js", badge: ".js", keywords: ["javascript", "js", "node", "mjs"] },
  { id: "ts", label: "TypeScript", ext: ".ts", badge: ".ts", keywords: ["typescript", "ts", "tsx"] },
  { id: "md", label: "Markdown", ext: ".md", badge: ".md", keywords: ["markdown", "md", "readme", "doc"] },
  { id: "txt", label: "Plain Text", ext: ".txt", badge: ".txt", keywords: ["text", "txt", "plain", "note"] },
  { id: "json", label: "JSON", ext: ".json", badge: ".json", keywords: ["json", "config", "data"] },
  { id: "html", label: "HTML", ext: ".html", badge: ".html", keywords: ["html", "htm", "web"] },
  { id: "css", label: "CSS", ext: ".css", badge: ".css", keywords: ["css", "style", "stylesheet"] },
  { id: "sh", label: "Shell Script", ext: ".sh", badge: ".sh", keywords: ["shell", "sh", "bash", "zsh", "script"] },
];

export const CUSTOM_TYPE_ID = "__custom__";

export function normalizeCustomExt(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, "").replace(/^\.+/, "");
  if (!cleaned) return "";
  return `.${cleaned}`;
}

export function extractDotQuery(rawInput: string): { base: string; dotSuffix: string | null } {
  const cleaned = rawInput
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "");
  const slashIdx = cleaned.lastIndexOf("/");
  const lastSegment = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;
  const dotIdx = lastSegment.lastIndexOf(".");
  if (dotIdx > 0) {
    const base =
      (slashIdx >= 0 ? cleaned.slice(0, slashIdx + 1) : "") +
      lastSegment.slice(0, dotIdx);
    const dotSuffix = lastSegment.slice(dotIdx + 1).toLowerCase();
    return { base, dotSuffix };
  }
  return { base: cleaned, dotSuffix: null };
}

export function hasExplicitExtension(rawName: string): boolean {
  const { dotSuffix } = extractDotQuery(rawName);
  return dotSuffix !== null && dotSuffix.length > 0;
}

export function filterFileTypes(rawInput: string): FileTypeOption[] {
  const trimmed = rawInput.trim();
  if (!trimmed) return NEW_FILE_TYPES;

  const { dotSuffix } = extractDotQuery(trimmed);

  if (dotSuffix !== null) {
    if (!dotSuffix) return NEW_FILE_TYPES;
    const matches = NEW_FILE_TYPES.filter((opt) => {
      const extNoDot = opt.ext.slice(1).toLowerCase();
      return (
        extNoDot.startsWith(dotSuffix) ||
        extNoDot.includes(dotSuffix) ||
        opt.label.toLowerCase().startsWith(dotSuffix)
      );
    });
    // Exact extension match first (e.g. ".c" -> C before C++/CSS), then prefix matches
    return matches.sort((a, b) => {
      const ae = a.ext.slice(1).toLowerCase();
      const be = b.ext.slice(1).toLowerCase();
      const aExact = ae === dotSuffix ? 0 : ae.startsWith(dotSuffix) ? 1 : 2;
      const bExact = be === dotSuffix ? 0 : be.startsWith(dotSuffix) ? 1 : 2;
      return aExact - bExact;
    });
  }

  const q = trimmed.toLowerCase();
  const matched = NEW_FILE_TYPES.filter((opt) => {
    const extNoDot = opt.ext.slice(1).toLowerCase();
    return (
      opt.label.toLowerCase().includes(q) ||
      opt.id.toLowerCase().includes(q) ||
      extNoDot.includes(q) ||
      opt.ext.toLowerCase().includes(q) ||
      opt.keywords.some((k) => k.includes(q))
    );
  });

  return matched.length > 0 ? matched : NEW_FILE_TYPES;
}

export function resolveFinalFileName(
  rawInput: string,
  selectedExt: string,
  isCustomMode = false
): string {
  const { base, dotSuffix } = extractDotQuery(rawInput);
  if (!base) return "";

  if (isCustomMode) {
    const norm = normalizeCustomExt(selectedExt);
    if (norm) return `${base}${norm}`;
    return dotSuffix ? `${base}.${dotSuffix}` : base;
  }

  if (dotSuffix !== null) {
    return selectedExt ? `${base}${selectedExt}` : `${base}.${dotSuffix}`;
  }

  return selectedExt ? `${base}${selectedExt}` : base;
}

export function NewFilePalette() {
  const {
    rootPath,
    rootName,
    openTabs,
    activeTabId,
    newFilePaletteOpen,
    closeNewFilePalette,
    createWorkspaceFile,
    openFolderPicker,
    newUntitledFile,
  } = useWorkspaceStore();

  const [rawName, setRawName] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [customExt, setCustomExt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const customExtInputRef = useRef<HTMLInputElement | null>(null);

  const filteredTypes = useMemo(() => filterFileTypes(rawName), [rawName]);
  const totalRows = filteredTypes.length + 1;
  const customRowIndex = filteredTypes.length;
  const isCustomSelected = selectedIndex === customRowIndex;

  useEffect(() => {
    if (!newFilePaletteOpen) return;
    setRawName("");
    setCustomExt("");
    setValidationError(null);
    setSubmitting(false);

    const activeTab = openTabs.find((t) => t.id === activeTabId);
    let defaultIdx = 0;
    if (activeTab?.name) {
      const lower = activeTab.name.toLowerCase();
      const matched = NEW_FILE_TYPES.findIndex((opt) => lower.endsWith(opt.ext));
      if (matched !== -1) defaultIdx = matched;
    }
    setSelectedIndex(defaultIdx);

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [newFilePaletteOpen, openTabs, activeTabId]);

  useEffect(() => {
    if (selectedIndex >= totalRows) {
      setSelectedIndex(0);
    }
  }, [totalRows, selectedIndex]);

  useEffect(() => {
    if (!rawName.trim()) return;
    if (filteredTypes.length > 0 && selectedIndex > filteredTypes.length) {
      setSelectedIndex(0);
    } else if (filteredTypes.length === 0) {
      setSelectedIndex(customRowIndex);
      const { dotSuffix } = extractDotQuery(rawName);
      if (dotSuffix && !customExt) {
        setCustomExt(`.${dotSuffix}`);
      }
    }
  }, [rawName, filteredTypes.length, customRowIndex, selectedIndex, customExt]);

  const selectedPreset = !isCustomSelected
    ? filteredTypes[selectedIndex] ?? null
    : null;

  const previewName = useMemo(() => {
    if (isCustomSelected) {
      return resolveFinalFileName(rawName, customExt, true);
    }
    return resolveFinalFileName(rawName, selectedPreset?.ext ?? "", false);
  }, [rawName, isCustomSelected, customExt, selectedPreset]);

  if (!newFilePaletteOpen) return null;

  const handleCreate = async (overrideExt?: string, forceCustom = false) => {
    const useCustom = forceCustom || (overrideExt === undefined && isCustomSelected);
    const extToUse = overrideExt ?? (useCustom ? customExt : selectedPreset?.ext ?? "");
    const finalName = resolveFinalFileName(rawName, extToUse, useCustom);

    if (!finalName) {
      setValidationError("Enter a file name first.");
      inputRef.current?.focus();
      return;
    }
    if (useCustom && !normalizeCustomExt(extToUse) && !hasExplicitExtension(rawName)) {
      setValidationError("Enter a custom extension (e.g. .sql, .env, .yaml).");
      customExtInputRef.current?.focus();
      return;
    }
    if (finalName.split("/").some((seg) => seg === ".." || seg === ".")) {
      setValidationError("Invalid relative path.");
      return;
    }

    setSubmitting(true);
    setValidationError(null);
    try {
      await createWorkspaceFile(finalName);
      closeNewFilePalette();
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeNewFilePalette();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % totalRows);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + totalRows) % totalRows);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (rootPath) {
        void handleCreate();
      }
    }
  };

  const isFiltered = filteredTypes.length < NEW_FILE_TYPES.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 pt-11 px-4"
      data-testid="new-file-palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeNewFilePalette();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New File"
        data-testid="new-file-palette"
        onKeyDown={handleKeyDown}
        className="w-full max-w-md overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-2xl animate-in fade-in slide-in-from-top-2 duration-150"
      >
        {/* Compact Header */}
        <div className="flex items-center justify-between border-b border-border/70 bg-muted/20 px-2.5 py-1.5 text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            <FilePlus className="h-3.5 w-3.5 shrink-0 text-foreground" />
            <span className="font-medium text-foreground">New File</span>
            {rootName && (
              <span className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {rootName}/
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={closeNewFilePalette}
            aria-label="Close New File Palette"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {!rootPath ? (
          <div className="space-y-2.5 p-3 text-xs">
            <p className="text-muted-foreground">
              Open a folder to create files directly inside your workspace.
            </p>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                className="h-7 gap-1.5 text-xs"
                onClick={() => {
                  closeNewFilePalette();
                  void openFolderPicker();
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Open Folder...
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                onClick={() => {
                  closeNewFilePalette();
                  newUntitledFile();
                }}
              >
                Untitled File
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Compact Input Bar */}
            <div className="flex items-center gap-2 border-b border-border/70 px-2.5 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={rawName}
                onChange={(e) => {
                  setRawName(e.target.value);
                  setSelectedIndex(0);
                  if (validationError) setValidationError(null);
                }}
                data-testid="new-file-name-input"
                placeholder="File name (e.g. main, app.c, main.j)..."
                className="flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
                disabled={submitting}
              />
              {previewName && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCreate()}
                  data-testid="new-file-create-btn"
                  className="flex shrink-0 items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-secondary-foreground hover:bg-secondary/80"
                >
                  <span className="max-w-[140px] truncate">{previewName}</span>
                  <CornerDownLeft className="h-2.5 w-2.5 opacity-70" />
                </button>
              )}
            </div>

            {validationError && (
              <div className="border-b border-destructive/30 bg-destructive/10 px-2.5 py-1 text-[11px] text-destructive">
                {validationError}
              </div>
            )}

            {/* Compact Filtered Type List */}
            <div className="max-h-56 overflow-y-auto p-1" role="listbox" aria-label="File types">
              {isFiltered && (
                <div className="px-2 py-0.5 text-[10px] text-muted-foreground">
                  Matching types ({filteredTypes.length})
                </div>
              )}

              {filteredTypes.map((opt, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-testid={`new-file-type-${opt.id}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      setSelectedIndex(idx);
                      if (rawName.trim()) {
                        void handleCreate(opt.ext, false);
                      } else {
                        inputRef.current?.focus();
                      }
                    }}
                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors ${
                      isSelected
                        ? "bg-accent text-accent-foreground"
                        : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <FileTypeIcon fileName={opt.id} className="h-4 w-4" />
                      <span className="font-medium text-foreground">{opt.label}</span>
                    </div>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {opt.badge}
                    </span>
                  </button>
                );
              })}

              {/* Pinned Custom Extension Row (Single Clean English Label) */}
              <div className="mt-1 border-t border-border/60 pt-1">
                <div
                  role="option"
                  aria-selected={isCustomSelected}
                  data-testid="new-file-type-custom"
                  onMouseEnter={() => setSelectedIndex(customRowIndex)}
                  onClick={() => {
                    setSelectedIndex(customRowIndex);
                    window.setTimeout(() => customExtInputRef.current?.focus(), 10);
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between rounded px-2 py-1 text-xs transition-colors ${
                    isCustomSelected
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FileTypeIcon fileName="custom" className="h-4 w-4" />
                    <span className="font-medium text-foreground">Custom...</span>
                  </div>
                  <span className="font-mono text-[10px] text-violet-300">
                    {normalizeCustomExt(customExt) || ".*"}
                  </span>
                </div>

                {isCustomSelected && (
                  <div
                    className="mt-1 flex items-center gap-1.5 rounded border border-border/80 bg-background/80 px-2 py-1"
                    data-testid="custom-ext-container"
                  >
                    <span className="text-[11px] text-muted-foreground">Ext:</span>
                    <input
                      ref={customExtInputRef}
                      type="text"
                      value={customExt}
                      onChange={(e) => {
                        setCustomExt(e.target.value);
                        if (validationError) setValidationError(null);
                      }}
                      data-testid="custom-ext-input"
                      placeholder=".sql, .env, .yaml..."
                      className="flex-1 bg-transparent font-mono text-xs text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
                    />
                    <Button
                      size="sm"
                      className="h-5 px-2 text-[10px]"
                      disabled={submitting || !rawName.trim()}
                      onClick={() => void handleCreate(customExt, true)}
                      data-testid="custom-ext-create-btn"
                    >
                      Create
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
