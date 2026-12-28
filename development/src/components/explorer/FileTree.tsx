import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  ChevronsDownUp,
  ClipboardPaste,
  Columns2,
  Copy,
  CopyPlus,
  ExternalLink,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Scissors,
  Trash2,
  Globe,
} from "lucide-react";
import { FileNode, toSafeRelativeWorkspacePath } from "@/lib/workspace";
import { FileTypeIcon } from "@/components/workspace/FileTypeIcon";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { isHtmlFilePath } from "@/lib/preview";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Item } from "@/components/ui/item";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

type InlineDraft =
  | { kind: "new-file"; parentDir: string }
  | { kind: "new-folder"; parentDir: string }
  | { kind: "rename"; targetPath: string; initialName: string; isDir: boolean };

interface ExplorerClipboard {
  mode: "copy" | "cut";
  path: string;
  name: string;
  isDir: boolean;
}

function parentDirOf(filePath: string): string {
  const trimmed = filePath.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx > 0 ? trimmed.slice(0, idx) : trimmed;
}

function normalizePathKey(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function findNodeByPath(nodes: FileNode[], targetKey: string): FileNode | null {
  for (const n of nodes) {
    if (normalizePathKey(n.path) === targetKey) return n;
    if (n.children) {
      const found = findNodeByPath(n.children, targetKey);
      if (found) return found;
    }
  }
  return null;
}

function InlineNameInput({
  kind,
  initialValue,
  depth,
  onConfirm,
  onCancel,
}: {
  kind: "new-file" | "new-folder" | "rename-file" | "rename-folder";
  initialValue: string;
  depth: number;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const valueRef = useRef(initialValue);
  valueRef.current = value;
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const committedRef = useRef(false);
  const readyForBlurRef = useRef(false);

  const commitOrCancel = (forceCancel = false) => {
    if (committedRef.current) return;
    committedRef.current = true;
    const trimmed = valueRef.current.trim();
    if (forceCancel || !trimmed) {
      onCancel();
      return;
    }
    onConfirm(trimmed);
  };

  useEffect(() => {
    // Focus after Radix ContextMenu finishes closing its focus trap
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        if (kind === "rename-file") {
          const dotIdx = initialValue.lastIndexOf(".");
          el.setSelectionRange(0, dotIdx > 0 ? dotIdx : initialValue.length);
        } else {
          el.select();
        }
        readyForBlurRef.current = true;
      });
    });

    // Guarantee clicking anywhere outside always commits/dismisses (never left stuck)
    const onOutsideMouseDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        commitOrCancel(false);
      }
    };
    document.addEventListener("mousedown", onOutsideMouseDown, true);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      document.removeEventListener("mousedown", onOutsideMouseDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, initialValue]);

  const indentPx = depth * 12 + 6;
  const paddingPx =
    kind === "new-folder" || kind === "rename-folder" ? indentPx : indentPx + 20;

  return (
    <div
      ref={wrapperRef}
      style={{ paddingInlineStart: `${paddingPx}px` }}
      className="flex items-center gap-1.5 py-0.5 pe-1.5"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
        {kind === "new-folder" || kind === "rename-folder" ? (
          <Folder className="h-3.5 w-3.5 text-primary/80" />
        ) : (
          <FileTypeIcon fileName={value || "file.txt"} className="h-3.5 w-3.5" />
        )}
      </span>
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={kind === "new-folder" ? "New folder name..." : "New file name..."}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitOrCancel(false);
          } else if (e.key === "Escape") {
            e.preventDefault();
            commitOrCancel(true);
          }
        }}
        onBlur={(e) => {
          const rel = e.relatedTarget as HTMLElement | null;
          if (!readyForBlurRef.current || rel?.hasAttribute("data-radix-collection-item")) {
            requestAnimationFrame(() => inputRef.current?.focus());
            return;
          }
          commitOrCancel(false);
        }}
        className="h-6 w-full min-w-0 rounded border border-primary/80 bg-secondary px-1.5 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none ring-1 ring-primary/40"
      />
    </div>
  );
}

interface TreeNodeProps {
  node: FileNode;
  depth: number;
  rootPath: string | null;
  draft: InlineDraft | null;
  selectedKey: string | null;
  clipboard: ExplorerClipboard | null;
  collapseSignal: number;
  onSelect: (path: string) => void;
  onStartNewFile: (parentDir: string) => void;
  onStartNewFolder: (parentDir: string) => void;
  onStartRename: (node: FileNode) => void;
  onCut: (node: FileNode) => void;
  onCopy: (node: FileNode) => void;
  onPasteInto: (destDir: string) => void;
  onDuplicate: (node: FileNode) => void;
  onReveal: (path: string) => void;
  onRequestDelete: (node: FileNode) => void;
  onConfirmDraft: (value: string) => void;
  onCancelDraft: () => void;
}

function TreeNode({
  node,
  depth,
  rootPath,
  draft,
  selectedKey,
  clipboard,
  collapseSignal,
  onSelect,
  onStartNewFile,
  onStartNewFolder,
  onStartRename,
  onCut,
  onCopy,
  onPasteInto,
  onDuplicate,
  onReveal,
  onRequestDelete,
  onConfirmDraft,
  onCancelDraft,
}: TreeNodeProps) {
  const [expanded, setExpanded] = useState(depth < 1);
  const { activeTabId, openFile, openFileToSide } = useWorkspaceStore();

  useEffect(() => {
    if (collapseSignal > 0) {
      setExpanded(false);
    }
  }, [collapseSignal]);

  const nodeKey = normalizePathKey(node.path);
  const isSelected = selectedKey === nodeKey;
  const isCut =
    clipboard?.mode === "cut" && normalizePathKey(clipboard.path) === nodeKey;

  const isDraftInsideThisFolder =
    node.is_dir &&
    draft !== null &&
    (draft.kind === "new-file" || draft.kind === "new-folder") &&
    normalizePathKey(draft.parentDir) === nodeKey;

  const isRenamingThis =
    draft !== null &&
    draft.kind === "rename" &&
    normalizePathKey(draft.targetPath) === nodeKey;

  useEffect(() => {
    if (isDraftInsideThisFolder) {
      setExpanded(true);
    }
  }, [isDraftInsideThisFolder]);

  const indentPx = depth * 12 + 6;
  // Chevron (14px) + gap-1.5 (6px) = 20px so file icons align vertically with folder icons at the same depth
  const filePaddingPx = indentPx + 20;

  const copyPath = () => {
    void navigator.clipboard?.writeText(node.path);
  };

  const copyRelativePath = () => {
    const rel = toSafeRelativeWorkspacePath(node.path, rootPath) ?? node.name;
    void navigator.clipboard?.writeText(rel);
  };

  if (isRenamingThis) {
    return (
      <InlineNameInput
        kind={node.is_dir ? "rename-folder" : "rename-file"}
        initialValue={node.name}
        depth={depth}
        onConfirm={onConfirmDraft}
        onCancel={onCancelDraft}
      />
    );
  }

  if (node.is_dir) {
    return (
      <div className="relative">
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <Item
              active={isSelected}
              style={{ paddingInlineStart: `${indentPx}px` }}
              onClick={() => {
                onSelect(node.path);
                setExpanded((prev) => !prev);
              }}
              onContextMenu={() => onSelect(node.path)}
              className={`gap-1.5 py-1 text-xs text-muted-foreground hover:text-foreground ${
                isCut ? "opacity-50" : ""
              }`}
            >
              {expanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-75" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75" />
              )}
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                {expanded ? (
                  <FolderOpen className="h-3.5 w-3.5 text-primary/80" />
                ) : (
                  <Folder className="h-3.5 w-3.5 text-primary/80" />
                )}
              </span>
              <span className="truncate">{node.name}</span>
            </Item>
          </ContextMenuTrigger>
          <ContextMenuContent
            className="w-52"
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <ContextMenuItem
              onClick={() => {
                setExpanded(true);
                onStartNewFile(node.path);
              }}
              className="gap-2 text-xs"
            >
              <FilePlus className="h-3.5 w-3.5" />
              <span>New File...</span>
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => {
                setExpanded(true);
                onStartNewFolder(node.path);
              }}
              className="gap-2 text-xs"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span>New Folder...</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => onCut(node)} className="gap-2 text-xs">
              <Scissors className="h-3.5 w-3.5" />
              <span>Cut</span>
              <ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => onCopy(node)} className="gap-2 text-xs">
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
              <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem
              disabled={!clipboard}
              onClick={() => {
                setExpanded(true);
                onPasteInto(node.path);
              }}
              className="gap-2 text-xs"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Paste</span>
              <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={() => onDuplicate(node)} className="gap-2 text-xs">
              <CopyPlus className="h-3.5 w-3.5" />
              <span>Duplicate</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => onStartRename(node)}
              className="gap-2 text-xs"
            >
              <Pencil className="h-3.5 w-3.5" />
              <span>Rename</span>
              <ContextMenuShortcut>F2</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuItem onClick={copyPath} className="gap-2 text-xs">
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Path</span>
            </ContextMenuItem>
            <ContextMenuItem onClick={copyRelativePath} className="gap-2 text-xs">
              <Copy className="h-3.5 w-3.5" />
              <span>Copy Relative Path</span>
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => onReveal(node.path)}
              className="gap-2 text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Reveal in File Explorer</span>
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onClick={() => onRequestDelete(node)}
              className="gap-2 text-xs text-destructive focus:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
              <ContextMenuShortcut>Del</ContextMenuShortcut>
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>

        {expanded && (
          <div className="relative">
            {/* Subtle VS Code-style vertical indent guide */}
            <span
              aria-hidden="true"
              style={{ insetInlineStart: `${indentPx + 7}px` }}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-border/50"
            />
            {isDraftInsideThisFolder && draft && (
              <InlineNameInput
                kind={draft.kind === "new-folder" ? "new-folder" : "new-file"}
                initialValue=""
                depth={depth + 1}
                onConfirm={onConfirmDraft}
                onCancel={onCancelDraft}
              />
            )}
            {node.children?.map((child) => (
              <TreeNode
                key={child.path}
                node={child}
                depth={depth + 1}
                rootPath={rootPath}
                draft={draft}
                selectedKey={selectedKey}
                clipboard={clipboard}
                collapseSignal={collapseSignal}
                onSelect={onSelect}
                onStartNewFile={onStartNewFile}
                onStartNewFolder={onStartNewFolder}
                onStartRename={onStartRename}
                onCut={onCut}
                onCopy={onCopy}
                onPasteInto={onPasteInto}
                onDuplicate={onDuplicate}
                onReveal={onReveal}
                onRequestDelete={onRequestDelete}
                onConfirmDraft={onConfirmDraft}
                onCancelDraft={onCancelDraft}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const fileParent = parentDirOf(node.path);

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Item
          active={activeTabId === node.path || isSelected}
          style={{ paddingInlineStart: `${filePaddingPx}px` }}
          onClick={(e) => {
            onSelect(node.path);
            if (e.altKey) {
              void openFileToSide(node.path);
            } else {
              void openFile(node.path);
            }
          }}
          onContextMenu={() => onSelect(node.path)}
          className={`gap-1.5 py-1 text-xs ${isCut ? "opacity-50" : ""}`}
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
            <FileTypeIcon fileName={node.name} className="h-3.5 w-3.5" />
          </span>
          <span className="truncate">{node.name}</span>
        </Item>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-52"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <ContextMenuItem
          onClick={() => void openFile(node.path)}
          className="gap-2 text-xs"
        >
          <FileTypeIcon fileName={node.name} className="h-3.5 w-3.5" />
          <span>Open</span>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => void openFileToSide(node.path)}
          className="gap-2 text-xs"
        >
          <Columns2 className="h-3.5 w-3.5" />
          <span>Open to the Side</span>
          <ContextMenuShortcut>Alt+Click</ContextMenuShortcut>
        </ContextMenuItem>
        {isHtmlFilePath(node.path) && (
          <ContextMenuItem
            onClick={() => {
              void openFile(node.path);
              void useWorkspaceStore.getState().openLivePreview(node.path);
            }}
            className="gap-2 text-xs text-emerald-400 focus:text-emerald-300"
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Open Live Preview</span>
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => onStartNewFile(fileParent)}
          className="gap-2 text-xs"
        >
          <FilePlus className="h-3.5 w-3.5" />
          <span>New File...</span>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onStartNewFolder(fileParent)}
          className="gap-2 text-xs"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          <span>New Folder...</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => onCut(node)} className="gap-2 text-xs">
          <Scissors className="h-3.5 w-3.5" />
          <span>Cut</span>
          <ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onCopy(node)} className="gap-2 text-xs">
          <Copy className="h-3.5 w-3.5" />
          <span>Copy</span>
          <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem
          disabled={!clipboard}
          onClick={() => onPasteInto(fileParent)}
          className="gap-2 text-xs"
        >
          <ClipboardPaste className="h-3.5 w-3.5" />
          <span>Paste</span>
          <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={() => onDuplicate(node)} className="gap-2 text-xs">
          <CopyPlus className="h-3.5 w-3.5" />
          <span>Duplicate</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => onStartRename(node)}
          className="gap-2 text-xs"
        >
          <Pencil className="h-3.5 w-3.5" />
          <span>Rename</span>
          <ContextMenuShortcut>F2</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem onClick={copyPath} className="gap-2 text-xs">
          <Copy className="h-3.5 w-3.5" />
          <span>Copy Path</span>
        </ContextMenuItem>
        <ContextMenuItem onClick={copyRelativePath} className="gap-2 text-xs">
          <Copy className="h-3.5 w-3.5" />
          <span>Copy Relative Path</span>
        </ContextMenuItem>
        <ContextMenuItem
          onClick={() => onReveal(node.path)}
          className="gap-2 text-xs"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          <span>Reveal in File Explorer</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          onClick={() => onRequestDelete(node)}
          className="gap-2 text-xs text-destructive focus:text-destructive"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>Delete</span>
          <ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function FileTree() {
  const {
    rootPath,
    rootName,
    fileTree,
    refreshTree,
    openNewFilePalette,
    createFileInDir,
    createFolderInDir,
    renameWorkspacePath,
    deleteWorkspacePath,
    copyWorkspacePath,
    moveWorkspacePath,
    revealWorkspacePath,
  } = useWorkspaceStore();

  const [draft, setDraft] = useState<InlineDraft | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<ExplorerClipboard | null>(null);
  const [collapseSignal, setCollapseSignal] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<FileNode | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const selectedKey = selectedPath ? normalizePathKey(selectedPath) : null;
  const selectedNode = useMemo(
    () => (selectedKey ? findNodeByPath(fileTree, selectedKey) : null),
    [fileTree, selectedKey]
  );

  const startNewFile = (parentDir: string) => {
    setActionError(null);
    setPendingDelete(null);
    setDraft({ kind: "new-file", parentDir });
  };

  const startNewFolder = (parentDir: string) => {
    setActionError(null);
    setPendingDelete(null);
    setDraft({ kind: "new-folder", parentDir });
  };

  const startRename = (node: FileNode) => {
    setActionError(null);
    setPendingDelete(null);
    setDraft({
      kind: "rename",
      targetPath: node.path,
      initialName: node.name,
      isDir: node.is_dir,
    });
  };

  const handleCut = (node: FileNode) => {
    setActionError(null);
    setClipboard({ mode: "cut", path: node.path, name: node.name, isDir: node.is_dir });
  };

  const handleCopy = (node: FileNode) => {
    setActionError(null);
    setClipboard({ mode: "copy", path: node.path, name: node.name, isDir: node.is_dir });
  };

  const handlePasteInto = async (destDir: string) => {
    if (!clipboard) return;
    setActionError(null);
    try {
      if (clipboard.mode === "copy") {
        await copyWorkspacePath(clipboard.path, destDir);
      } else {
        await moveWorkspacePath(clipboard.path, destDir);
        setClipboard(null);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDuplicate = async (node: FileNode) => {
    setActionError(null);
    try {
      await copyWorkspacePath(node.path, parentDirOf(node.path));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReveal = async (targetPath: string) => {
    setActionError(null);
    try {
      await revealWorkspacePath(targetPath);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmDraft = async (value: string) => {
    const current = draft;
    setDraft(null);
    if (!current) return;
    setActionError(null);
    try {
      if (current.kind === "new-file") {
        await createFileInDir(current.parentDir, value);
      } else if (current.kind === "new-folder") {
        await createFolderInDir(current.parentDir, value);
      } else if (current.kind === "rename") {
        if (value !== current.initialName) {
          await renameWorkspacePath(current.targetPath, value);
        }
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleConfirmDelete = async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    setActionError(null);
    try {
      await deleteWorkspacePath(target.path);
      if (selectedKey && normalizePathKey(target.path) === selectedKey) {
        setSelectedPath(null);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (draft) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.key === "F2" && selectedNode) {
      e.preventDefault();
      startRename(selectedNode);
    } else if (e.key === "Delete" && selectedNode) {
      e.preventDefault();
      setActionError(null);
      setPendingDelete(selectedNode);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && selectedNode) {
      e.preventDefault();
      handleCopy(selectedNode);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "x" && selectedNode) {
      e.preventDefault();
      handleCut(selectedNode);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v" && clipboard) {
      e.preventDefault();
      const targetDir = selectedNode
        ? selectedNode.is_dir
          ? selectedNode.path
          : parentDirOf(selectedNode.path)
        : rootPath;
      if (targetDir) {
        void handlePasteInto(targetDir);
      }
    }
  };

  const isRootDraft =
    rootPath !== null &&
    draft !== null &&
    (draft.kind === "new-file" || draft.kind === "new-folder") &&
    normalizePathKey(draft.parentDir) === normalizePathKey(rootPath);

  return (
    <div
      tabIndex={0}
      onKeyDown={handleTreeKeyDown}
      className="flex h-full min-w-0 flex-col overflow-hidden bg-card/40 outline-none"
    >
      <div className="buz-explorer-header flex h-9 shrink-0 items-center justify-between gap-1 border-b border-border/60 px-2">
        <span title={rootName || "Explorer"} className="min-w-0 flex-1 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {rootName || "Explorer"}
        </span>
        <div className="flex shrink-0 items-center gap-0">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="New File"
                data-testid="explorer-new-file-btn"
                className="h-6 w-6"
                onClick={() => {
                  if (rootPath) {
                    startNewFile(rootPath);
                  } else {
                    openNewFilePalette();
                  }
                }}
              >
                <FilePlus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New File (Ctrl+N)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="New Folder"
                data-testid="explorer-new-folder-btn"
                className="h-6 w-6"
                disabled={!rootPath}
                onClick={() => {
                  if (rootPath) startNewFolder(rootPath);
                }}
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New Folder</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Refresh Explorer"
                className="buz-explorer-secondary h-6 w-6"
                onClick={() => void refreshTree()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Refresh Explorer</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Collapse All Folders"
                data-testid="explorer-collapse-all-btn"
                className="buz-explorer-secondary h-6 w-6"
                disabled={fileTree.length === 0}
                onClick={() => setCollapseSignal((c) => c + 1)}
              >
                <ChevronsDownUp className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Collapse All Folders</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="flex min-h-0 flex-1 flex-col">
            <ScrollArea className="flex-1 p-1.5">
              {isRootDraft && draft && (
                <InlineNameInput
                  kind={draft.kind === "new-folder" ? "new-folder" : "new-file"}
                  initialValue=""
                  depth={0}
                  onConfirm={(val) => void handleConfirmDraft(val)}
                  onCancel={() => setDraft(null)}
                />
              )}
              {fileTree.length === 0 && !isRootDraft ? (
                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                  No files found
                </p>
              ) : (
                fileTree.map((node) => (
                  <TreeNode
                    key={node.path}
                    node={node}
                    depth={0}
                    rootPath={rootPath}
                    draft={draft}
                    selectedKey={selectedKey}
                    clipboard={clipboard}
                    collapseSignal={collapseSignal}
                    onSelect={setSelectedPath}
                    onStartNewFile={startNewFile}
                    onStartNewFolder={startNewFolder}
                    onStartRename={startRename}
                    onCut={handleCut}
                    onCopy={handleCopy}
                    onPasteInto={(dir) => void handlePasteInto(dir)}
                    onDuplicate={(n) => void handleDuplicate(n)}
                    onReveal={(p) => void handleReveal(p)}
                    onRequestDelete={(n) => {
                      setDraft(null);
                      setActionError(null);
                      setPendingDelete(n);
                    }}
                    onConfirmDraft={(val) => void handleConfirmDraft(val)}
                    onCancelDraft={() => setDraft(null)}
                  />
                ))
              )}
            </ScrollArea>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          className="w-52"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          <ContextMenuItem
            disabled={!rootPath}
            onClick={() => {
              if (rootPath) startNewFile(rootPath);
            }}
            className="gap-2 text-xs"
          >
            <FilePlus className="h-3.5 w-3.5" />
            <span>New File...</span>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!rootPath}
            onClick={() => {
              if (rootPath) startNewFolder(rootPath);
            }}
            className="gap-2 text-xs"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>New Folder...</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!clipboard || !rootPath}
            onClick={() => {
              if (rootPath) void handlePasteInto(rootPath);
            }}
            className="gap-2 text-xs"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Paste</span>
            <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!rootPath}
            onClick={() => {
              if (rootPath) void handleReveal(rootPath);
            }}
            className="gap-2 text-xs"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Reveal in File Explorer</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => void refreshTree()}
            className="gap-2 text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh Explorer</span>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {pendingDelete && (
        <div className="shrink-0 border-t border-destructive/40 bg-destructive/10 px-2.5 py-2 space-y-1.5">
          <p className="text-[11px] text-foreground leading-snug">
            Delete {pendingDelete.is_dir ? "folder" : "file"}{" "}
            <span className="font-mono font-semibold">{pendingDelete.name}</span>?
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              onClick={() => setPendingDelete(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="destructive"
              className="h-6 px-2.5 text-[11px]"
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </Button>
          </div>
        </div>
      )}

      {actionError && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
          <span className="truncate">{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="shrink-0 text-[10px] underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
