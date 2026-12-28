import { create } from "zustand";
import {
  basename,
  copyWorkspaceEntry,
  createWorkspaceFolder,
  deleteWorkspaceEntry,
  revealInFileExplorer,
  FileNode,
  listWorkspaceFiles,
  pickFileDialog,
  pickFolderDialog,
  pickSaveFileDialog,
  readWorkspaceFile,
  renameWorkspaceEntry,
  writeWorkspaceFile,
} from "@/lib/workspace";
import {
  detectLanguage,
  extractSurroundingSnippet,
} from "@/lib/editorLanguages";
import { useConfigStore } from "@/store/configStore";
import { startLivePreviewServer, stopLivePreviewServer } from "@/lib/preview";
import { lspDidChange, lspDidSave } from "@/lib/lsp";
import { useLspStore } from "@/store/lspStore";
import { useGitStore } from "@/store/gitStore";

export type SidebarView = "explorer" | "search" | "git" | "debug" | "extensions";
export type TabKind = "file" | "extension" | "git-diff";
export type EditorGroup = "primary" | "secondary";
export type SplitDirection = "none" | "horizontal" | "vertical";

export type ExtensionDetailSection = "details" | "features" | "settings" | "security";

export interface OpenTab {
  id: string;
  kind?: TabKind;
  extensionId?: string;
  extensionSection?: ExtensionDetailSection;
  diffPath?: string;
  diffStaged?: boolean;
  isPreview?: boolean;
  path: string | null;
  name: string;
  content: string;
  dirty: boolean;
}

export interface RecentFolder {
  path: string;
  name: string;
}

export interface CursorPosition {
  line: number;
  col: number;
  selectedText: string;
}

export interface AskAgentPayload {
  filePath: string | null;
  fileName: string;
  language: string;
  line: number;
  col: number;
  selectedText: string;
  surroundingCode: string;
  createdAt: number;
}

const RECENT_KEY = "buz-ide.recent-folders";
const MAX_RECENT = 5;

function loadRecentFolders(): RecentFolder[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function saveRecentFolders(folders: RecentFolder[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(folders.slice(0, MAX_RECENT)));
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

interface WorkspaceState {
  rootPath: string | null;
  rootName: string | null;
  fileTree: FileNode[];
  openTabs: OpenTab[];
  activeTabId: string | null;
  splitDirection: SplitDirection;
  activeGroup: EditorGroup;
  primaryTabIds: string[];
  secondaryTabIds: string[];
  primaryActiveTabId: string | null;
  secondaryActiveTabId: string | null;
  cursor: CursorPosition;
  lastEditedAt: number | null;
  pendingAgentPrompt: AskAgentPayload | null;
  recentFolders: RecentFolder[];
  showExplorer: boolean;
  activeSidebarView: SidebarView;
  showTerminal: boolean;
  showAgentPanel: boolean;
  runMode: "file" | "project";
  isRunning: boolean;
  contextFiles: string[];
  newFilePaletteOpen: boolean;
  quickOpenOpen: boolean;
  focusSearchInputNonce: number;
  pendingReveal: { filePath: string; line: number; column: number; nonce: number } | null;
  terminalOutputLines: string[];
  terminalHasError: boolean;
  livePreviewOpen: boolean;
  livePreviewUrl: string | null;
  livePreviewBaseUrl: string | null;
  livePreviewPort: number | null;
  livePreviewReloadKey: number;
  livePreviewCssTick: number;
  livePreviewMaximized: boolean;
  error: string | null;

  openNewFilePalette: () => void;
  closeNewFilePalette: () => void;
  openQuickOpen: () => void;
  closeQuickOpen: () => void;
  openSearchPanel: () => void;
  openFileAtLocation: (filePath: string, line: number, column?: number) => Promise<void>;
  clearPendingReveal: () => void;
  clearRecentFolders: () => void;
  createWorkspaceFile: (relativeFileName: string) => Promise<void>;
  createFileInDir: (parentDir: string, fileName: string) => Promise<void>;
  createFolderInDir: (parentDir: string, folderName: string) => Promise<void>;
  renameWorkspacePath: (oldPath: string, newName: string) => Promise<void>;
  deleteWorkspacePath: (targetPath: string) => Promise<void>;
  copyWorkspacePath: (srcPath: string, destDir: string) => Promise<void>;
  moveWorkspacePath: (srcPath: string, destDir: string) => Promise<void>;
  revealWorkspacePath: (targetPath: string) => Promise<void>;
  openFolder: (folderPath: string) => Promise<void>;
  openFolderPicker: () => Promise<void>;
  closeFolder: () => void;
  refreshTree: () => Promise<void>;
  reloadOpenFilesFromDisk: () => Promise<void>;
  openFile: (filePath: string) => Promise<void>;
  openFilePicker: () => Promise<void>;
  newUntitledFile: () => void;
  openExtensionTab: (
    extensionId: string,
    name: string,
    pin?: boolean,
    section?: ExtensionDetailSection
  ) => void;
  setExtensionTabSection: (
    extensionId: string,
    section: ExtensionDetailSection
  ) => void;
  openGitDiffTab: (relPath: string, staged: boolean) => void;
  pinTab: (tabId: string) => void;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  closeAllTabs: () => void;
  setActiveTab: (tabId: string, group?: EditorGroup) => void;
  focusGroup: (group: EditorGroup) => void;
  splitEditor: (direction?: "horizontal" | "vertical", tabId?: string) => void;
  toggleSplitDirection: () => void;
  closeSplitGroup: () => void;
  moveTabToOtherGroup: (tabId: string, fromGroup: EditorGroup) => void;
  closeTabInGroup: (tabId: string, group: EditorGroup) => void;
  openFileToSide: (filePath: string) => Promise<void>;
  updateTabContent: (tabId: string, content: string) => void;
  setCursor: (line: number, col: number, selectedText: string) => void;
  saveActiveFile: () => Promise<void>;
  saveAllDirtyFiles: () => Promise<void>;
  autoSaveDirtyFiles: () => Promise<void>;
  askAgentAtCursor: () => void;
  askAgentFromTerminal: (selectedText: string) => void;
  clearPendingAgentPrompt: () => void;

  selectSidebarView: (view: SidebarView) => void;
  toggleExplorer: () => void;
  toggleTerminal: () => void;
  toggleAgentPanel: () => void;
  setRunMode: (mode: "file" | "project") => void;
  appendTerminalOutput: (chunk: string) => void;
  clearTerminalOutput: () => void;
  openLivePreview: (initialFilePath?: string | null) => Promise<void>;
  closeLivePreview: () => Promise<void>;
  setLivePreviewUrl: (url: string) => void;
  reloadLivePreview: () => void;
  setLivePreviewMaximized: (maximized: boolean) => void;
  clearError: () => void;
}

let untitledCounter = 1;


function addTabToActiveGroupState(
  state: WorkspaceState,
  tabId: string
): Pick<
  WorkspaceState,
  "activeTabId" | "primaryTabIds" | "secondaryTabIds" | "primaryActiveTabId" | "secondaryActiveTabId"
> {
  if (state.splitDirection !== "none" && state.activeGroup === "secondary") {
    const secondaryTabIds = state.secondaryTabIds.includes(tabId)
      ? state.secondaryTabIds
      : [...state.secondaryTabIds, tabId];
    return {
      activeTabId: tabId,
      primaryTabIds: state.primaryTabIds,
      secondaryTabIds,
      primaryActiveTabId: state.primaryActiveTabId,
      secondaryActiveTabId: tabId,
    };
  }
  const primaryTabIds = state.primaryTabIds.includes(tabId)
    ? state.primaryTabIds
    : [...state.primaryTabIds, tabId];
  return {
    activeTabId: tabId,
    primaryTabIds,
    secondaryTabIds: state.secondaryTabIds,
    primaryActiveTabId: tabId,
    secondaryActiveTabId: state.secondaryActiveTabId,
  };
}

function reconcileGroupsWithOpenTabs(
  state: WorkspaceState,
  nextTabs: OpenTab[],
  preferredActiveId: string | null
): Partial<WorkspaceState> {
  const validIds = new Set(nextTabs.map((t) => t.id));
  let primaryTabIds = state.primaryTabIds.filter((id) => validIds.has(id));
  let secondaryTabIds = state.secondaryTabIds.filter((id) => validIds.has(id));

  // Ensure any tab in nextTabs not yet in either group is placed in primary
  for (const t of nextTabs) {
    if (!primaryTabIds.includes(t.id) && !secondaryTabIds.includes(t.id)) {
      primaryTabIds.push(t.id);
    }
  }

  let splitDirection = state.splitDirection;
  let activeGroup = state.activeGroup;
  let primaryActiveTabId: string | null =
    state.primaryActiveTabId && primaryTabIds.includes(state.primaryActiveTabId)
      ? state.primaryActiveTabId
      : primaryTabIds[primaryTabIds.length - 1] ?? null;
  let secondaryActiveTabId: string | null =
    state.secondaryActiveTabId && secondaryTabIds.includes(state.secondaryActiveTabId)
      ? state.secondaryActiveTabId
      : secondaryTabIds[secondaryTabIds.length - 1] ?? null;

  // Auto-collapse split when one side empties (VS Code / Zed behavior)
  if (splitDirection !== "none") {
    if (secondaryTabIds.length === 0) {
      splitDirection = "none";
      activeGroup = "primary";
      secondaryActiveTabId = null;
    } else if (primaryTabIds.length === 0) {
      primaryTabIds = secondaryTabIds;
      primaryActiveTabId = secondaryActiveTabId;
      secondaryTabIds = [];
      secondaryActiveTabId = null;
      splitDirection = "none";
      activeGroup = "primary";
    }
  }

  const activeTabId =
    preferredActiveId && validIds.has(preferredActiveId)
      ? preferredActiveId
      : activeGroup === "secondary"
        ? secondaryActiveTabId ?? primaryActiveTabId
        : primaryActiveTabId;

  if (activeGroup === "primary" && activeTabId && primaryTabIds.includes(activeTabId)) {
    primaryActiveTabId = activeTabId;
  } else if (activeGroup === "secondary" && activeTabId && secondaryTabIds.includes(activeTabId)) {
    secondaryActiveTabId = activeTabId;
  }

  return {
    openTabs: nextTabs,
    activeTabId,
    splitDirection,
    activeGroup,
    primaryTabIds,
    secondaryTabIds,
    primaryActiveTabId,
    secondaryActiveTabId,
  };
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  rootPath: null,
  rootName: null,
  fileTree: [],
  openTabs: [],
  activeTabId: null,
  splitDirection: "none",
  activeGroup: "primary",
  primaryTabIds: [],
  secondaryTabIds: [],
  primaryActiveTabId: null,
  secondaryActiveTabId: null,
  cursor: { line: 1, col: 1, selectedText: "" },
  lastEditedAt: null,
  pendingAgentPrompt: null,
  recentFolders: loadRecentFolders(),
  showExplorer: true,
  activeSidebarView: "explorer",
  showTerminal: false,
  showAgentPanel: true,
  runMode: "file",
  isRunning: false,
  contextFiles: [],
  newFilePaletteOpen: false,
  quickOpenOpen: false,
  focusSearchInputNonce: 0,
  pendingReveal: null,
  terminalOutputLines: [],
  terminalHasError: false,
  livePreviewOpen: false,
  livePreviewUrl: null,
  livePreviewBaseUrl: null,
  livePreviewPort: null,
  livePreviewReloadKey: 0,
  livePreviewCssTick: 0,
  livePreviewMaximized: false,
  error: null,

  openNewFilePalette: () => set({ newFilePaletteOpen: true }),
  closeNewFilePalette: () => set({ newFilePaletteOpen: false }),
  openQuickOpen: () => set({ quickOpenOpen: true }),
  closeQuickOpen: () => set({ quickOpenOpen: false }),
  openSearchPanel: () =>
    set((state) => ({
      showExplorer: true,
      activeSidebarView: "search",
      focusSearchInputNonce: state.focusSearchInputNonce + 1,
    })),
  openFileAtLocation: async (filePath: string, line: number, column = 1) => {
    await get().openFile(filePath);
    set((state) => ({
      pendingReveal: {
        filePath,
        line: Math.max(1, line),
        column: Math.max(1, column),
        nonce: (state.pendingReveal?.nonce ?? 0) + 1,
      },
    }));
  },
  clearPendingReveal: () => set({ pendingReveal: null }),
  clearRecentFolders: () => {
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // ignore storage errors
    }
    set({ recentFolders: [] });
  },

  createWorkspaceFile: async (relativeFileName: string) => {
    const rootPath = get().rootPath;
    if (!rootPath) {
      throw new Error("No workspace folder is open.");
    }
    const cleanRel = relativeFileName
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+/, "");
    if (!cleanRel) {
      throw new Error("File name cannot be empty.");
    }
    const sep = rootPath.includes("\\") ? "\\" : "/";
    const normalizedRoot = rootPath.replace(/[\/]+$/, "");
    const joinedRel = sep === "\\" ? cleanRel.replace(/\//g, "\\") : cleanRel;
    const fullPath = `${normalizedRoot}${sep}${joinedRel}`;

    const existing = get().openTabs.find(
      (t) => t.kind !== "extension" && t.kind !== "git-diff" && t.path === fullPath
    );
    if (existing) {
      set({ activeTabId: existing.id });
      return;
    }

    await writeWorkspaceFile(fullPath, "");
    await get().refreshTree();
    await get().openFile(fullPath);
  },

  createFileInDir: async (parentDir: string, fileName: string) => {
    const cleanName = fileName.trim().replace(/^[\/]+/, "");
    if (!cleanName) throw new Error("File name cannot be empty.");
    const sep = parentDir.includes("\\") ? "\\" : "/";
    const base = parentDir.replace(/[\/]+$/, "");
    const joined = sep === "\\" ? cleanName.replace(/\//g, "\\") : cleanName;
    const fullPath = `${base}${sep}${joined}`;
    await writeWorkspaceFile(fullPath, "");
    await get().refreshTree();
    await get().openFile(fullPath);
  },

  createFolderInDir: async (parentDir: string, folderName: string) => {
    const cleanName = folderName.trim().replace(/^[\/]+/, "");
    if (!cleanName) throw new Error("Folder name cannot be empty.");
    const sep = parentDir.includes("\\") ? "\\" : "/";
    const base = parentDir.replace(/[\/]+$/, "");
    const joined = sep === "\\" ? cleanName.replace(/\//g, "\\") : cleanName;
    const fullPath = `${base}${sep}${joined}`;
    await createWorkspaceFolder(fullPath);
    await get().refreshTree();
  },

  renameWorkspacePath: async (oldPath: string, newName: string) => {
    const cleanName = newName.trim();
    if (!cleanName || cleanName.includes("/") || cleanName.includes("\\")) {
      throw new Error("Invalid name.");
    }
    const sep = oldPath.includes("\\") ? "\\" : "/";
    const trimmed = oldPath.replace(/[\/]+$/, "");
    const lastSep = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    const parent = lastSep >= 0 ? trimmed.slice(0, lastSep) : "";
    const newPath = parent ? `${parent}${sep}${cleanName}` : cleanName;
    if (newPath === trimmed) return;

    await renameWorkspaceEntry(trimmed, newPath);
    await get().refreshTree();

    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const oldNorm = norm(trimmed);
    const oldPrefix = `${oldNorm}/`;

    set((state) => {
      const idMap = new Map<string, string>();
      const nextTabs = state.openTabs.map((tab) => {
        if ((tab.kind === "extension" || tab.kind === "git-diff") || !tab.path) return tab;
        const tabNorm = norm(tab.path);
        if (tabNorm === oldNorm) {
          idMap.set(tab.id, newPath);
          return { ...tab, id: newPath, path: newPath, name: basename(newPath) };
        }
        if (tabNorm.startsWith(oldPrefix)) {
          const suffix = tab.path.slice(trimmed.length);
          const updatedPath = `${newPath}${suffix}`;
          idMap.set(tab.id, updatedPath);
          return { ...tab, id: updatedPath, path: updatedPath, name: basename(updatedPath) };
        }
        return tab;
      });
      const remap = (id: string) => idMap.get(id) ?? id;
      const remapOpt = (id: string | null) => (id ? remap(id) : null);
      return {
        openTabs: nextTabs,
        activeTabId: remapOpt(state.activeTabId),
        primaryTabIds: state.primaryTabIds.map(remap),
        secondaryTabIds: state.secondaryTabIds.map(remap),
        primaryActiveTabId: remapOpt(state.primaryActiveTabId),
        secondaryActiveTabId: remapOpt(state.secondaryActiveTabId),
      };
    });
  },

  deleteWorkspacePath: async (targetPath: string) => {
    const trimmed = targetPath.replace(/[\/]+$/, "");
    await deleteWorkspaceEntry(trimmed);
    await get().refreshTree();

    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const targetNorm = norm(trimmed);
    const targetPrefix = `${targetNorm}/`;

    set((state) => {
      const remaining = state.openTabs.filter((tab) => {
        if ((tab.kind === "extension" || tab.kind === "git-diff") || !tab.path) return true;
        const tabNorm = norm(tab.path);
        return tabNorm !== targetNorm && !tabNorm.startsWith(targetPrefix);
      });
      const stillHasActive = remaining.some((t) => t.id === state.activeTabId);
      const nextActive = stillHasActive
        ? state.activeTabId
        : remaining.length > 0
        ? remaining[remaining.length - 1].id
        : null;
      return reconcileGroupsWithOpenTabs(state, remaining, nextActive);
    });
  },

  copyWorkspacePath: async (srcPath: string, destDir: string) => {
    await copyWorkspaceEntry(srcPath, destDir);
    await get().refreshTree();
  },

  moveWorkspacePath: async (srcPath: string, destDir: string) => {
    const trimmedSrc = srcPath.replace(/[\/]+$/, "");
    const trimmedDest = destDir.replace(/[\/]+$/, "");
    const name = basename(trimmedSrc);
    const sep = trimmedDest.includes("\\") ? "\\" : "/";
    const newPath = `${trimmedDest}${sep}${name}`;

    const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();
    const srcNorm = norm(trimmedSrc);
    const destNorm = norm(trimmedDest);
    if (norm(newPath) === srcNorm) return;
    if (destNorm === srcNorm || destNorm.startsWith(`${srcNorm}/`)) {
      throw new Error("Cannot move a folder into itself.");
    }

    await renameWorkspaceEntry(trimmedSrc, newPath);
    await get().refreshTree();

    const srcPrefix = `${srcNorm}/`;
    set((state) => {
      const idMap = new Map<string, string>();
      const nextTabs = state.openTabs.map((tab) => {
        if ((tab.kind === "extension" || tab.kind === "git-diff") || !tab.path) return tab;
        const tabNorm = norm(tab.path);
        if (tabNorm === srcNorm) {
          idMap.set(tab.id, newPath);
          return { ...tab, id: newPath, path: newPath, name: basename(newPath) };
        }
        if (tabNorm.startsWith(srcPrefix)) {
          const suffix = tab.path.slice(trimmedSrc.length);
          const updatedPath = `${newPath}${suffix}`;
          idMap.set(tab.id, updatedPath);
          return { ...tab, id: updatedPath, path: updatedPath, name: basename(updatedPath) };
        }
        return tab;
      });
      const remap = (id: string) => idMap.get(id) ?? id;
      const remapOpt = (id: string | null) => (id ? remap(id) : null);
      return {
        openTabs: nextTabs,
        activeTabId: remapOpt(state.activeTabId),
        primaryTabIds: state.primaryTabIds.map(remap),
        secondaryTabIds: state.secondaryTabIds.map(remap),
        primaryActiveTabId: remapOpt(state.primaryActiveTabId),
        secondaryActiveTabId: remapOpt(state.secondaryActiveTabId),
      };
    });
  },

  revealWorkspacePath: async (targetPath: string) => {
    await revealInFileExplorer(targetPath);
  },

  openFolder: async (folderPath: string) => {
    if (get().rootPath && get().rootPath !== folderPath) {
      void useLspStore.getState().resetAll();
    useGitStore.getState().reset();
    }
    set({ error: null });
    try {
      const tree = await listWorkspaceFiles(folderPath);
      const name = basename(folderPath);
      const nextRecent = [
        { path: folderPath, name },
        ...get().recentFolders.filter((r) => r.path !== folderPath),
      ].slice(0, MAX_RECENT);
      saveRecentFolders(nextRecent);

      set({
        rootPath: folderPath,
        rootName: name,
        fileTree: tree,
        recentFolders: nextRecent,
        showExplorer: true,
        activeSidebarView: "explorer",
        showAgentPanel: true,
      });
      void useGitStore.getState().refresh();
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  openFolderPicker: async () => {
    const selected = await pickFolderDialog();
    if (selected) {
      await get().openFolder(selected);
    }
  },

  closeFolder: () => {
    void useLspStore.getState().resetAll();
    void stopLivePreviewServer().catch(() => {});
    set({
      rootPath: null,
      rootName: null,
      fileTree: [],
      openTabs: [],
      activeTabId: null,
      splitDirection: "none",
      activeGroup: "primary",
      primaryTabIds: [],
      secondaryTabIds: [],
      primaryActiveTabId: null,
      secondaryActiveTabId: null,
      cursor: { line: 1, col: 1, selectedText: "" },
      lastEditedAt: null,
      pendingAgentPrompt: null,
      showTerminal: false,
      livePreviewOpen: false,
      livePreviewUrl: null,
      livePreviewBaseUrl: null,
      livePreviewPort: null,
      livePreviewMaximized: false,
      contextFiles: [],
      error: null,
    });
  },

  refreshTree: async () => {
    const { rootPath } = get();
    if (!rootPath) return;
    try {
      const tree = await listWorkspaceFiles(rootPath);
      set({ fileTree: tree });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  reloadOpenFilesFromDisk: async () => {
    await get().refreshTree();
    const tabs = get().openTabs;
    const updates = new Map<string, string | null>();
    for (const tab of tabs) {
      if ((tab.kind === "extension" || tab.kind === "git-diff") || !tab.path || tab.dirty) {
        continue;
      }
      try {
        const fresh = await readWorkspaceFile(tab.path);
        if (fresh !== tab.content) {
          updates.set(tab.id, fresh);
        }
      } catch {
        // File was deleted on disk (e.g. untracked discard or branch switch)
        updates.set(tab.id, null);
      }
    }
    if (updates.size === 0) return;
    set((state) => {
      const nextTabs = state.openTabs
        .filter((t) => updates.get(t.id) !== null)
        .map((t) => {
          const fresh = updates.get(t.id);
          return typeof fresh === "string" ? { ...t, content: fresh, dirty: false } : t;
        });
      const activeStillExists = nextTabs.some((t) => t.id === state.activeTabId);
      const nextActive = activeStillExists
        ? state.activeTabId
        : nextTabs.length > 0
          ? nextTabs[nextTabs.length - 1].id
          : null;
      return reconcileGroupsWithOpenTabs(state, nextTabs, nextActive);
    });
  },

  openFile: async (filePath: string) => {
    const existing = get().openTabs.find(
      (t) => t.kind !== "extension" && t.kind !== "git-diff" && t.path === filePath
    );
    if (existing) {
      set((state) => ({
        ...addTabToActiveGroupState(state, existing.id),
        cursor: { line: 1, col: 1, selectedText: "" },
      }));
      return;
    }

    set({ error: null });
    try {
      const content = await readWorkspaceFile(filePath);
      const tab: OpenTab = {
        id: filePath,
        kind: "file",
        path: filePath,
        name: basename(filePath),
        content,
        dirty: false,
      };
      set((state) => ({
        openTabs: [...state.openTabs, tab],
        ...addTabToActiveGroupState(state, tab.id),
        cursor: { line: 1, col: 1, selectedText: "" },
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  openFilePicker: async () => {
    const selected = await pickFileDialog();
    if (selected) {
      await get().openFile(selected);
    }
  },

  newUntitledFile: () => {
    const id = `untitled-${untitledCounter}`;
    const name = `Untitled-${untitledCounter}`;
    untitledCounter += 1;
    const tab: OpenTab = {
      id,
      kind: "file",
      path: null,
      name,
      content: "",
      dirty: true,
    };
    set((state) => ({
      openTabs: [...state.openTabs, tab],
      ...addTabToActiveGroupState(state, tab.id),
      cursor: { line: 1, col: 1, selectedText: "" },
    }));
  },

  openExtensionTab: (
    extensionId: string,
    name: string,
    pin = false,
    section: ExtensionDetailSection = "details"
  ) => {
    const tabId = `ext:${extensionId}`;
    set((state) => {
      // 1. If this exact extension tab is already open, focus it (and pin/switch section if requested)
      const exact = state.openTabs.find(
        (t) => t.kind === "extension" && t.extensionId === extensionId
      );
      if (exact) {
        return {
          activeTabId: exact.id,
          openTabs: state.openTabs.map((t) =>
            t.id === exact.id
              ? {
                  ...t,
                  isPreview: pin ? false : t.isPreview,
                  extensionSection: section,
                }
              : t
          ),
        };
      }

      // 2. If not pinning and an existing extension preview tab is open, reuse & update it in place (VS Code Preview Mode)
      if (!pin) {
        const previewIdx = state.openTabs.findIndex(
          (t) => t.kind === "extension" && t.isPreview
        );
        if (previewIdx !== -1) {
          const updatedTabs = [...state.openTabs];
          updatedTabs[previewIdx] = {
            id: tabId,
            kind: "extension",
            extensionId,
            extensionSection: section,
            isPreview: true,
            path: null,
            name,
            content: "",
            dirty: false,
          };
          return {
            openTabs: updatedTabs,
            activeTabId: tabId,
          };
        }
      }

      // 3. Otherwise open a new extension tab and activate it immediately
      const nextTab: OpenTab = {
        id: tabId,
        kind: "extension",
        extensionId,
        extensionSection: section,
        isPreview: !pin,
        path: null,
        name,
        content: "",
        dirty: false,
      };
      return {
        openTabs: [...state.openTabs, nextTab],
        ...addTabToActiveGroupState(state, tabId),
      };
    });
  },

  setExtensionTabSection: (
    extensionId: string,
    section: ExtensionDetailSection
  ) => {
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.kind === "extension" && t.extensionId === extensionId
          ? { ...t, extensionSection: section }
          : t
      ),
    }));
  },

  openGitDiffTab: (relPath: string, staged: boolean) => {
    const cleanRel = relPath.replace(/\\/g, "/");
    const tabId = `git-diff:${staged ? "staged" : "unstaged"}:${cleanRel}`;
    const fileName = cleanRel.split("/").pop() ?? cleanRel;
    const label = `${fileName} (${staged ? "Staged" : "Diff"})`;
    set((state) => {
      const existing = state.openTabs.find((t) => t.id === tabId);
      if (existing) {
        return addTabToActiveGroupState(state, existing.id);
      }
      const nextTab: OpenTab = {
        id: tabId,
        kind: "git-diff",
        diffPath: cleanRel,
        diffStaged: staged,
        path: null,
        name: label,
        content: "",
        dirty: false,
      };
      return {
        openTabs: [...state.openTabs, nextTab],
        ...addTabToActiveGroupState(state, tabId),
      };
    });
  },

  pinTab: (tabId: string) =>
    set((state) => ({
      openTabs: state.openTabs.map((t) =>
        t.id === tabId ? { ...t, isPreview: false } : t
      ),
    })),

  closeTab: (tabId: string) => {
    set((state) => {
      const remaining = state.openTabs.filter((t) => t.id !== tabId);
      const nextActive =
        state.activeTabId === tabId
          ? remaining.length > 0
            ? remaining[remaining.length - 1].id
            : null
          : state.activeTabId;
      return {
        ...reconcileGroupsWithOpenTabs(state, remaining, nextActive),
        cursor: { line: 1, col: 1, selectedText: "" },
      };
    });
  },

  closeTabInGroup: (tabId: string, group: EditorGroup) => {
    set((state) => {
      if (state.splitDirection === "none") {
        const remaining = state.openTabs.filter((t) => t.id !== tabId);
        const nextActive =
          state.activeTabId === tabId
            ? remaining.length > 0
              ? remaining[remaining.length - 1].id
              : null
            : state.activeTabId;
        return {
          ...reconcileGroupsWithOpenTabs(state, remaining, nextActive),
          cursor: { line: 1, col: 1, selectedText: "" },
        };
      }

      const nextPrimary =
        group === "primary"
          ? state.primaryTabIds.filter((id) => id !== tabId)
          : state.primaryTabIds;
      const nextSecondary =
        group === "secondary"
          ? state.secondaryTabIds.filter((id) => id !== tabId)
          : state.secondaryTabIds;

      const stillReferenced =
        nextPrimary.includes(tabId) || nextSecondary.includes(tabId);
      const nextTabs = stillReferenced
        ? state.openTabs
        : state.openTabs.filter((t) => t.id !== tabId);

      const intermediate: WorkspaceState = {
        ...state,
        primaryTabIds: nextPrimary,
        secondaryTabIds: nextSecondary,
      };
      return {
        ...reconcileGroupsWithOpenTabs(intermediate, nextTabs, null),
        cursor: { line: 1, col: 1, selectedText: "" },
      };
    });
  },

  closeOtherTabs: (tabId: string) => {
    set((state) => {
      const kept = state.openTabs.filter((t) => t.id === tabId);
      return {
        ...reconcileGroupsWithOpenTabs(
          {
            ...state,
            splitDirection: "none",
            activeGroup: "primary",
            primaryTabIds: kept.map((t) => t.id),
            secondaryTabIds: [],
          },
          kept,
          kept.length > 0 ? kept[0].id : null
        ),
        cursor: { line: 1, col: 1, selectedText: "" },
      };
    });
  },

  closeTabsToRight: (tabId: string) => {
    set((state) => {
      const idx = state.openTabs.findIndex((t) => t.id === tabId);
      if (idx < 0) return state;
      const kept = state.openTabs.slice(0, idx + 1);
      const activeStillExists = kept.some((t) => t.id === state.activeTabId);
      return {
        ...reconcileGroupsWithOpenTabs(
          state,
          kept,
          activeStillExists ? state.activeTabId : kept[kept.length - 1]?.id ?? null
        ),
        cursor: activeStillExists
          ? state.cursor
          : { line: 1, col: 1, selectedText: "" },
      };
    });
  },

  closeAllTabs: () => {
    set({
      openTabs: [],
      activeTabId: null,
      splitDirection: "none",
      activeGroup: "primary",
      primaryTabIds: [],
      secondaryTabIds: [],
      primaryActiveTabId: null,
      secondaryActiveTabId: null,
      cursor: { line: 1, col: 1, selectedText: "" },
    });
  },

  setActiveTab: (tabId: string, group?: EditorGroup) =>
    set((state) => {
      const targetGroup: EditorGroup =
        group ??
        (state.splitDirection !== "none" &&
        state.secondaryTabIds.includes(tabId) &&
        !state.primaryTabIds.includes(tabId)
          ? "secondary"
          : state.activeGroup);
      if (targetGroup === "secondary" && state.splitDirection !== "none") {
        return {
          activeGroup: "secondary",
          activeTabId: tabId,
          secondaryActiveTabId: tabId,
          cursor: { line: 1, col: 1, selectedText: "" },
        };
      }
      return {
        activeGroup: "primary",
        activeTabId: tabId,
        primaryActiveTabId: tabId,
        cursor: { line: 1, col: 1, selectedText: "" },
      };
    }),

  focusGroup: (group: EditorGroup) =>
    set((state) => {
      if (group === "secondary" && state.splitDirection === "none") return state;
      const nextActive =
        group === "secondary"
          ? state.secondaryActiveTabId ?? state.secondaryTabIds[0] ?? state.activeTabId
          : state.primaryActiveTabId ?? state.primaryTabIds[0] ?? state.activeTabId;
      return {
        activeGroup: group,
        activeTabId: nextActive,
      };
    }),

  splitEditor: (direction = "horizontal", tabId?: string) =>
    set((state) => {
      const targetId = tabId ?? state.activeTabId ?? state.openTabs[0]?.id;
      if (!targetId) return state;
      const primaryTabIds =
        state.primaryTabIds.length > 0
          ? state.primaryTabIds
          : state.openTabs.map((t) => t.id);
      const secondaryTabIds = state.secondaryTabIds.includes(targetId)
        ? state.secondaryTabIds
        : [...state.secondaryTabIds, targetId];
      return {
        splitDirection: direction,
        activeGroup: "secondary",
        primaryTabIds,
        secondaryTabIds,
        primaryActiveTabId: state.primaryActiveTabId ?? primaryTabIds[0] ?? targetId,
        secondaryActiveTabId: targetId,
        activeTabId: targetId,
      };
    }),

  toggleSplitDirection: () =>
    set((state) => {
      if (state.splitDirection === "none") return state;
      return {
        splitDirection:
          state.splitDirection === "horizontal" ? "vertical" : "horizontal",
      };
    }),

  closeSplitGroup: () =>
    set((state) => {
      if (state.splitDirection === "none") return state;
      const merged = [...state.primaryTabIds];
      for (const id of state.secondaryTabIds) {
        if (!merged.includes(id)) merged.push(id);
      }
      const nextActive = state.activeTabId ?? merged[merged.length - 1] ?? null;
      return {
        splitDirection: "none",
        activeGroup: "primary",
        primaryTabIds: merged,
        secondaryTabIds: [],
        primaryActiveTabId: nextActive,
        secondaryActiveTabId: null,
        activeTabId: nextActive,
      };
    }),

  moveTabToOtherGroup: (tabId: string, fromGroup: EditorGroup) =>
    set((state) => {
      if (state.splitDirection === "none") {
        // Open split and move tab to secondary if primary has other tabs, else duplicate
        const primaryIds =
          state.primaryTabIds.length > 0
            ? state.primaryTabIds
            : state.openTabs.map((t) => t.id);
        const remainingPrimary =
          primaryIds.length > 1
            ? primaryIds.filter((id) => id !== tabId)
            : primaryIds;
        return {
          splitDirection: "horizontal",
          activeGroup: "secondary",
          primaryTabIds: remainingPrimary,
          secondaryTabIds: [tabId],
          primaryActiveTabId: remainingPrimary[remainingPrimary.length - 1] ?? null,
          secondaryActiveTabId: tabId,
          activeTabId: tabId,
        };
      }

      const toGroup: EditorGroup = fromGroup === "primary" ? "secondary" : "primary";
      let nextPrimary =
        fromGroup === "primary"
          ? state.primaryTabIds.filter((id) => id !== tabId)
          : state.primaryTabIds.includes(tabId)
            ? state.primaryTabIds
            : [...state.primaryTabIds, tabId];
      let nextSecondary =
        fromGroup === "secondary"
          ? state.secondaryTabIds.filter((id) => id !== tabId)
          : state.secondaryTabIds.includes(tabId)
            ? state.secondaryTabIds
            : [...state.secondaryTabIds, tabId];

      const intermediate: WorkspaceState = {
        ...state,
        activeGroup: toGroup,
        primaryTabIds: nextPrimary,
        secondaryTabIds: nextSecondary,
        primaryActiveTabId:
          toGroup === "primary" ? tabId : nextPrimary[nextPrimary.length - 1] ?? null,
        secondaryActiveTabId:
          toGroup === "secondary" ? tabId : nextSecondary[nextSecondary.length - 1] ?? null,
      };
      return reconcileGroupsWithOpenTabs(intermediate, state.openTabs, tabId);
    }),

  openFileToSide: async (filePath: string) => {
    const before = get();
    if (before.splitDirection === "none" && before.openTabs.length > 0) {
      // Ensure primary has existing tabs, then focus secondary so openFile opens there
      set({
        splitDirection: "horizontal",
        activeGroup: "secondary",
        primaryTabIds:
          before.primaryTabIds.length > 0
            ? before.primaryTabIds
            : before.openTabs.map((t) => t.id),
        primaryActiveTabId: before.primaryActiveTabId ?? before.activeTabId,
      });
    } else if (before.splitDirection !== "none") {
      set({ activeGroup: "secondary" });
    }
    await get().openFile(filePath);
    const after = get();
    if (after.splitDirection !== "none" && after.secondaryTabIds.length === 0) {
      set({ splitDirection: "none", activeGroup: "primary" });
    }
  },

  updateTabContent: (tabId: string, content: string) => {
    set((state) => ({
      lastEditedAt: Date.now(),
      openTabs: state.openTabs.map((t) =>
        t.id === tabId ? { ...t, content, dirty: true } : t
      ),
    }));
  },

  setCursor: (line, col, selectedText) =>
    set({ cursor: { line, col, selectedText } }),

  saveActiveFile: async () => {
    const { openTabs, activeTabId, rootPath, refreshTree } = get();
    const active = openTabs.find((t) => t.id === activeTabId);
    if (!active || (active.kind === "extension" || active.kind === "git-diff")) return;

    let targetPath = active.path;
    let isNewSave = false;

    if (!targetPath) {
      const suggested = rootPath ? `${rootPath}/${active.name}` : active.name;
      const chosen = await pickSaveFileDialog(suggested);
      if (!chosen) return;
      targetPath = chosen;
      isNewSave = true;
    }

    try {
      await writeWorkspaceFile(targetPath, active.content);
      void lspDidChange(targetPath, active.content).catch(() => {}).then(() => lspDidSave(targetPath!, active.content).catch(() => {}));
      const nextName = basename(targetPath);
      set((state) => ({
        activeTabId: isNewSave ? targetPath : state.activeTabId,
        primaryTabIds: isNewSave
          ? state.primaryTabIds.map((id) => (id === active.id ? targetPath! : id))
          : state.primaryTabIds,
        secondaryTabIds: isNewSave
          ? state.secondaryTabIds.map((id) => (id === active.id ? targetPath! : id))
          : state.secondaryTabIds,
        primaryActiveTabId:
          isNewSave && state.primaryActiveTabId === active.id
            ? targetPath
            : state.primaryActiveTabId,
        secondaryActiveTabId:
          isNewSave && state.secondaryActiveTabId === active.id
            ? targetPath
            : state.secondaryActiveTabId,
        openTabs: state.openTabs.map((t) =>
          t.id === active.id
            ? { ...t, id: targetPath!, path: targetPath!, name: nextName, dirty: false }
            : t
        ),
      }));

      if (isNewSave && rootPath) {
        await refreshTree();
      }
      if (rootPath) {
        void useGitStore.getState().refresh();
      }

      if (get().livePreviewOpen) {
        if (targetPath.toLowerCase().endsWith(".css")) {
          set((state) => ({ livePreviewCssTick: state.livePreviewCssTick + 1 }));
        } else {
          set((state) => ({ livePreviewReloadKey: state.livePreviewReloadKey + 1 }));
        }
      }

      // Hot-reload config.json immediately if the user just saved it
      const { configPath, initConfig } = useConfigStore.getState();
      if (
        (configPath && targetPath === configPath) ||
        nextName.toLowerCase() === "config.json"
      ) {
        await initConfig();
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  saveAllDirtyFiles: async () => {
    const dirtyWithPath = get().openTabs.filter(
      (t) => t.kind !== "extension" && t.kind !== "git-diff" && t.dirty && t.path
    );
    let savedAnyNonCss = false;
    let savedAnyCss = false;
    for (const tab of dirtyWithPath) {
      if (!tab.path) continue;
      try {
        await writeWorkspaceFile(tab.path, tab.content);
        void lspDidChange(tab.path, tab.content).catch(() => {}).then(() => lspDidSave(tab.path!, tab.content).catch(() => {}));
        if (tab.path.toLowerCase().endsWith(".css")) {
          savedAnyCss = true;
        } else {
          savedAnyNonCss = true;
        }
        set((state) => ({
          openTabs: state.openTabs.map((t) =>
            t.id === tab.id ? { ...t, dirty: false } : t
          ),
        }));
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (dirtyWithPath.length > 0 && get().rootPath) {
      void useGitStore.getState().refresh();
    }
    if (get().livePreviewOpen) {
      if (savedAnyNonCss) {
        set((state) => ({ livePreviewReloadKey: state.livePreviewReloadKey + 1 }));
      } else if (savedAnyCss) {
        set((state) => ({ livePreviewCssTick: state.livePreviewCssTick + 1 }));
      }
    }
  },

  autoSaveDirtyFiles: async () => {
    const dirtyWithPath = get().openTabs.filter(
      (t) => t.kind !== "extension" && t.kind !== "git-diff" && t.dirty && t.path
    );
    for (const tab of dirtyWithPath) {
      if (!tab.path) continue;
      try {
        await writeWorkspaceFile(tab.path, tab.content);
        set((state) => ({
          openTabs: state.openTabs.map((t) =>
            t.id === tab.id ? { ...t, dirty: false } : t
          ),
          ...(state.livePreviewOpen
            ? tab.path!.toLowerCase().endsWith(".css")
              ? { livePreviewCssTick: state.livePreviewCssTick + 1 }
              : { livePreviewReloadKey: state.livePreviewReloadKey + 1 }
            : {}),
        }));
      } catch {
        // Keep dirty flag if silent auto-save fails
      }
    }
  },

  askAgentAtCursor: () => {
    const { openTabs, activeTabId, cursor, contextFiles } = get();
    const active = openTabs.find((t) => t.id === activeTabId);
    if (!active || (active.kind === "extension" || active.kind === "git-diff")) return;

    const { label } = detectLanguage(active.name);
    const surroundingCode = extractSurroundingSnippet(active.content, cursor.line);
    const nextContextFiles = contextFiles.includes(active.name)
      ? contextFiles
      : [...contextFiles, active.name];

    set({
      showAgentPanel: true,
      contextFiles: nextContextFiles,
      pendingAgentPrompt: {
        filePath: active.path,
        fileName: active.name,
        language: label,
        line: cursor.line,
        col: cursor.col,
        selectedText: cursor.selectedText,
        surroundingCode,
        createdAt: Date.now(),
      },
    });
  },

  askAgentFromTerminal: (selectedText: string) => {
    const clean = selectedText.trim();
    if (!clean) return;
    set({
      showAgentPanel: true,
      pendingAgentPrompt: {
        filePath: null,
        fileName: "Terminal",
        language: "shell",
        line: 1,
        col: 1,
        selectedText: clean,
        surroundingCode: clean,
        createdAt: Date.now(),
      },
    });
  },

  clearPendingAgentPrompt: () => set({ pendingAgentPrompt: null }),

  selectSidebarView: (view) =>
    set((s) => {
      if (s.showExplorer && s.activeSidebarView === view) {
        return { showExplorer: false };
      }
      return { showExplorer: true, activeSidebarView: view };
    }),

  toggleExplorer: () => set((s) => ({ showExplorer: !s.showExplorer })),
  toggleTerminal: () => set((s) => ({ showTerminal: !s.showTerminal })),
  toggleAgentPanel: () => set((s) => ({ showAgentPanel: !s.showAgentPanel })),
  setRunMode: (mode) => set({ runMode: mode }),
  appendTerminalOutput: (chunk) =>
    set((s) => {
      // Strip ANSI escape sequences and control chars
      const stripped = chunk
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
        .replace(/\x1b\][^\x07]*\x07/g, "")
        .replace(/\r/g, "");
      const incoming = stripped
        .split("\n")
        .map((l) => l.trimEnd())
        .filter((l) => l.trim().length > 0);
      if (incoming.length === 0) return s;
      const merged = [...s.terminalOutputLines, ...incoming].slice(-40);
      const recentTail = merged.slice(-12).join("\n");
      const hasError =
        /\b(error|exception|traceback|panic|syntaxerror|typeerror|referenceerror|cannot find|undefined:|segmentation fault|failed)\b/i.test(
          recentTail
        );
      return {
        terminalOutputLines: merged,
        terminalHasError: hasError,
      };
    }),
  clearTerminalOutput: () =>
    set({ terminalOutputLines: [], terminalHasError: false }),
  openLivePreview: async (initialFilePath?: string | null) => {
    const { rootPath, openTabs, activeTabId, saveActiveFile } = get();
    if (!rootPath) {
      set({ error: "Open a workspace folder before starting Live Preview." });
      return;
    }

    const activeTab = openTabs.find((t) => t.id === activeTabId);
    if (activeTab?.dirty && activeTab.path) {
      await saveActiveFile();
    }

    const targetFile =
      initialFilePath !== undefined
        ? initialFilePath
        : activeTab?.path &&
          (activeTab.path.toLowerCase().endsWith(".html") ||
            activeTab.path.toLowerCase().endsWith(".htm"))
        ? activeTab.path
        : null;

    set({ error: null });
    try {
      const info = await startLivePreviewServer(targetFile);
      set((state) => ({
        livePreviewOpen: true,
        livePreviewPort: info.port,
        livePreviewBaseUrl: info.baseUrl,
        livePreviewUrl: info.url,
        livePreviewReloadKey: state.livePreviewReloadKey + 1,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  closeLivePreview: async () => {
    set({
      livePreviewOpen: false,
      livePreviewUrl: null,
      livePreviewBaseUrl: null,
      livePreviewPort: null,
      livePreviewMaximized: false,
    });
    try {
      await stopLivePreviewServer();
    } catch {
      // Ignore stop errors if already stopped
    }
  },

  setLivePreviewUrl: (url: string) => set({ livePreviewUrl: url }),

  reloadLivePreview: () =>
    set((state) => ({ livePreviewReloadKey: state.livePreviewReloadKey + 1 })),

  setLivePreviewMaximized: (maximized: boolean) =>
    set({ livePreviewMaximized: maximized }),

  clearError: () => set({ error: null }),
}));
