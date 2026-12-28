import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compartment, EditorState, Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
} from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { nextDiagnostic, openLintPanel, setDiagnostics } from "@codemirror/lint";
import {
  Sparkles,
  Copy,
  Scissors,
  ClipboardPaste,
  TextSelect,
  Search,
  ChevronUp,
  ChevronDown,
  X,
  CornerDownRight,
  AlertCircle,
  AlertTriangle,
} from "lucide-react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { detectLanguage } from "@/lib/editorLanguages";
import { createBuzEditorTheme } from "@/lib/editorTheme";
import {
  getLspLanguageId,
  lspDefinition,
  lspDidChange,
  lspDidClose,
  lspDidOpen,
  lspRestart,
  normalizeLspPath,
} from "@/lib/lsp";
import {
  createLspExtensions,
  mapLspDiagnosticsToCodeMirror,
  offsetToLspPos,
} from "@/lib/lspCodeMirror";
import {
  getEffectiveEditorFontSize,
  useConfigStore,
} from "@/store/configStore";
import { useLspStore } from "@/store/lspStore";
import { useDapStore } from "@/store/dapStore";
import { createDapCodeMirrorExtensions, setDapEditorStateEffect } from "@/lib/dapCodeMirror";
import { EditorGroup, OpenTab, useWorkspaceStore } from "@/store/workspaceStore";
import { PluginStatusBarSlot } from "@/components/extensions/PluginContributionSlots";

export type EditorCommand =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll"
  | "find";

export function dispatchEditorCommand(command: EditorCommand) {
  window.dispatchEvent(
    new CustomEvent<{ command: EditorCommand }>("buz:editor-command", {
      detail: { command },
    })
  );
}

const EMPTY_DIAGNOSTICS: import("@/lib/lsp").LspDiagnostic[] = [];
const EMPTY_BREAKPOINTS: import("@/store/dapStore").BreakpointEntry[] = [];
const openLspViewCounts = new Map<string, number>();

interface CodeMirrorViewProps {
  tab: OpenTab;
  group?: EditorGroup;
}

export function CodeMirrorView({ tab, group = "primary" }: CodeMirrorViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const findInputRef = useRef<HTMLInputElement | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const tabIdRef = useRef(tab.id);
  tabIdRef.current = tab.id;
  const tabPathRef = useRef(tab.path);
  tabPathRef.current = tab.path;
  const groupRef = useRef<EditorGroup>(group);
  groupRef.current = group;
  const isApplyingExternalRef = useRef(false);
  const lspChangeTimerRef = useRef<number | null>(null);
  const pendingLspTextRef = useRef<string | null>(null);

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCaseSensitive, setFindCaseSensitive] = useState(false);
  const [findMatchIndex, setFindMatchIndex] = useState(0);

  const {
    config,
    editorZoomOffset,
    zoomEditorIn,
    zoomEditorOut,
    resetEditorZoom,
  } = useConfigStore();
  const {
    cursor,
    pendingReveal,
    openFileAtLocation,
    updateTabContent,
    setCursor,
    askAgentAtCursor,
    clearPendingReveal,
  } = useWorkspaceStore();

  const lspLanguageId = getLspLanguageId(tab.path || tab.name);
  const normalizedPath = tab.path ? normalizeLspPath(tab.path) : null;
  const lspDiagnostics = useLspStore((s) =>
    normalizedPath ? s.diagnosticsByPath[normalizedPath] ?? EMPTY_DIAGNOSTICS : EMPTY_DIAGNOSTICS
  );
  const lspStatus = useLspStore((s) =>
    lspLanguageId ? s.statusByLanguage[lspLanguageId] ?? null : null
  );
  const lspStatusRef = useRef(lspStatus);
  lspStatusRef.current = lspStatus;

  const dapBreakpoints = useDapStore((s) =>
    tab.path ? s.breakpointsByPath[tab.path] ?? EMPTY_BREAKPOINTS : EMPTY_BREAKPOINTS
  );
  const dapActiveFilePath = useDapStore((s) => s.activeFilePath);
  const dapActiveLine = useDapStore((s) => s.activeLine);
  const dapStatus = useDapStore((s) => s.status);
  const dapScopes = useDapStore((s) => s.scopes);
  const dapSessionId = useDapStore((s) => s.sessionId);
  const dapFrameId = useDapStore((s) => s.activeFrameId);

  const errorCount = useMemo(
    () => lspDiagnostics.filter((d) => d.severity === "error").length,
    [lspDiagnostics]
  );
  const warningCount = useMemo(
    () => lspDiagnostics.filter((d) => d.severity === "warning").length,
    [lspDiagnostics]
  );

  const flushPendingLspSync = useCallback(async () => {
    if (lspChangeTimerRef.current !== null) {
      window.clearTimeout(lspChangeTimerRef.current);
      lspChangeTimerRef.current = null;
    }
    const text = pendingLspTextRef.current;
    const path = tabPathRef.current;
    if (text !== null && path && lspStatusRef.current?.status === "running") {
      pendingLspTextRef.current = null;
      try {
        await lspDidChange(path, text);
      } catch {
        // Ignore transient sync errors
      }
    }
  }, []);

  const scheduleLspSync = useCallback((docText: string) => {
    const path = tabPathRef.current;
    if (!path || lspStatusRef.current?.status !== "running") return;
    pendingLspTextRef.current = docText;
    if (lspChangeTimerRef.current !== null) {
      window.clearTimeout(lspChangeTimerRef.current);
    }
    lspChangeTimerRef.current = window.setTimeout(() => {
      lspChangeTimerRef.current = null;
      const latest = pendingLspTextRef.current;
      const latestPath = tabPathRef.current;
      if (latest !== null && latestPath) {
        pendingLspTextRef.current = null;
        void lspDidChange(latestPath, latest);
      }
    }, 180);
  }, []);

  const fontSize = getEffectiveEditorFontSize(
    config?.editor.font_size,
    editorZoomOffset
  );
  const codeFontFamily = config?.editor.font_family;
  const wordWrap = config?.editor.word_wrap ?? true;
  const tabSize = config?.editor.tab_size ?? 2;
  const showLineNumbers = config?.editor.show_line_numbers ?? true;
  const autoSaveOn = config?.editor.auto_save_background ?? true;
  const { label: langLabel, extension: langExtension } = detectLanguage(tab.name);

  // Open & close document with Rust LSP manager
  useEffect(() => {
    const filePath = tab.path;
    if (!filePath || !lspLanguageId) return;
    let cancelled = false;

    const refKey = normalizeLspPath(filePath);
    const prevCount = openLspViewCounts.get(refKey) ?? 0;
    openLspViewCounts.set(refKey, prevCount + 1);

    if (prevCount === 0) {
      void lspDidOpen(lspLanguageId, filePath, tab.content)
        .then((status) => {
          if (!cancelled && status) {
            useLspStore.getState().setServerStatus(status);
          }
        })
        .catch(() => {
          // Ignore LSP startup errors in non-Tauri environments
        });
    }

    return () => {
      cancelled = true;
      if (lspChangeTimerRef.current !== null) {
        window.clearTimeout(lspChangeTimerRef.current);
        lspChangeTimerRef.current = null;
      }
      pendingLspTextRef.current = null;
      const nextCount = (openLspViewCounts.get(refKey) ?? 1) - 1;
      if (nextCount <= 0) {
        openLspViewCounts.delete(refKey);
        useLspStore.getState().clearDiagnostics(filePath);
        void lspDidClose(filePath).catch(() => {});
      } else {
        openLspViewCounts.set(refKey, nextCount);
      }
    };
    // Open once per tab/path/language; content updates flow via didChange
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.path, lspLanguageId]);

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const lspExtensions = createLspExtensions({
      fileName: tab.name,
      getFilePath: () => tabPathRef.current,
      isServerRunning: () => lspStatusRef.current?.status === "running",
      flushPendingSync: flushPendingLspSync,
      onGoToLocation: (filePath, line, column) => {
        void openFileAtLocation(filePath, line, column);
      },
    });

    const dapExt = createDapCodeMirrorExtensions((lineNum) => {
      const curPath = tabPathRef.current;
      if (curPath) {
        void useDapStore.getState().toggleBreakpoint(curPath, lineNum);
      }
    });

    const extensions: Extension[] = [
      dapExt,
      ...(showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []),
      ...(wordWrap ? [EditorView.lineWrapping] : []),
      EditorState.tabSize.of(tabSize),
      indentUnit.of(" ".repeat(tabSize)),
      highlightActiveLine(),
      drawSelection(),
      history(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      themeCompartmentRef.current.of(createBuzEditorTheme(fontSize, codeFontFamily)),
      ...lspExtensions,
      keymap.of([...closeBracketsKeymap, indentWithTab, ...defaultKeymap, ...historyKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !isApplyingExternalRef.current) {
          const nextText = update.state.doc.toString();
          updateTabContent(tabIdRef.current, nextText);
          scheduleLspSync(nextText);
        }
        if (update.selectionSet || update.docChanged) {
          const sel = update.state.selection.main;
          const lineInfo = update.state.doc.lineAt(sel.head);
          const col = sel.head - lineInfo.from + 1;
          const selectedText = sel.empty
            ? ""
            : update.state.sliceDoc(sel.from, sel.to);
          setCursor(lineInfo.number, col, selectedText);
        }
      }),
    ];

    if (langExtension) {
      extensions.push(langExtension);
    }

    const state = EditorState.create({
      doc: tab.content,
      extensions,
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Recreate editor view when switching tab id, language, or non-font display settings
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, langLabel, wordWrap, tabSize, showLineNumbers]);

  // Clear pending debounced didChange when file is saved (didSave already synced latest content)
  useEffect(() => {
    if (!tab.dirty && lspChangeTimerRef.current !== null) {
      window.clearTimeout(lspChangeTimerRef.current);
      lspChangeTimerRef.current = null;
      pendingLspTextRef.current = null;
    }
  }, [tab.dirty]);

  // Push live LSP diagnostics into CodeMirror's lint state
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const mapped = mapLspDiagnosticsToCodeMirror(view.state.doc, lspDiagnostics);
    view.dispatch(setDiagnostics(view.state, mapped));
  }, [lspDiagnostics, tab.id, langLabel, wordWrap, tabSize, showLineNumbers]);

  // Sync external tab.content updates (e.g., Coder Mode Apply) live into CodeMirror without remounting
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (currentDoc === tab.content) return;
    isApplyingExternalRef.current = true;
    try {
      const prevAnchor = Math.min(view.state.selection.main.anchor, tab.content.length);
      const prevHead = Math.min(view.state.selection.main.head, tab.content.length);
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: tab.content },
        selection: { anchor: prevAnchor, head: prevHead },
      });
      if (useWorkspaceStore.getState().activeGroup === group) {
        scheduleLspSync(tab.content);
      }
    } finally {
      isApplyingExternalRef.current = false;
    }
  }, [tab.id, tab.content, scheduleLspSync]);

  // Sync DAP breakpoints (normal/conditional/logpoint), inline variable values, hover inspector & active line
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const breakpoints = dapBreakpoints
      .filter((b) => b.enabled)
      .map((b) => ({
        line: b.line,
        kind: (b.logMessage
          ? "logpoint"
          : b.condition
            ? "conditional"
            : "normal") as "normal" | "conditional" | "logpoint",
        tooltip: b.logMessage
          ? `Logpoint: ${b.logMessage}`
          : b.condition
            ? `Condition: ${b.condition}`
            : undefined,
      }));
    const isThisFilePaused =
      dapStatus === "paused" &&
      Boolean(tab.path) &&
      Boolean(dapActiveFilePath) &&
      normalizeLspPath(dapActiveFilePath!) === normalizeLspPath(tab.path!);
    const activeLine = isThisFilePaused ? dapActiveLine : null;
    const inlineVariables = isThisFilePaused ? dapScopes[0]?.variables ?? [] : [];
    view.dispatch({
      effects: setDapEditorStateEffect.of({
        breakpoints,
        activeExecutionLine: activeLine,
        inlineVariables,
        sessionId: isThisFilePaused ? dapSessionId : null,
        frameId: isThisFilePaused ? dapFrameId : null,
      }),
    });
    if (activeLine && activeLine >= 1 && activeLine <= view.state.doc.lines) {
      const lineObj = view.state.doc.line(activeLine);
      view.dispatch({
        effects: EditorView.scrollIntoView(lineObj.from, { y: "center" }),
      });
    }
  }, [
    dapBreakpoints,
    dapStatus,
    dapActiveFilePath,
    dapActiveLine,
    dapScopes,
    dapSessionId,
    dapFrameId,
    tab.path,
  ]);

    // Jump to line/column when triggered from Search in Files or Go to Definition
  useEffect(() => {
    if (!pendingReveal || !tab.path) return;
    if (useWorkspaceStore.getState().activeGroup !== group) return;
    if (normalizeLspPath(pendingReveal.filePath) !== normalizeLspPath(tab.path)) {
      return;
    }
    const view = viewRef.current;
    if (!view) return;

    const totalLines = view.state.doc.lines;
    const targetLineNum = Math.min(Math.max(1, pendingReveal.line), totalLines);
    const lineObj = view.state.doc.line(targetLineNum);
    const colOffset = Math.max(0, pendingReveal.column - 1);
    const pos = Math.min(lineObj.from + colOffset, lineObj.to);

    view.dispatch({
      selection: { anchor: pos, head: pos },
      effects: EditorView.scrollIntoView(pos, { y: "center" }),
    });
    view.focus();
    clearPendingReveal();
  }, [pendingReveal, tab.id, tab.path, clearPendingReveal]);

  // Reconfigure font size & family in-place via Compartment so cursor, scroll, and undo history stay intact
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        createBuzEditorTheme(fontSize, codeFontFamily)
      ),
    });
  }, [fontSize, codeFontFamily]);

  // Ctrl/Cmd + Mouse Wheel zooms editor code font smoothly without scaling the whole IDE UI
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (e.deltaY < 0) {
        zoomEditorIn();
      } else if (e.deltaY > 0) {
        zoomEditorOut();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomEditorIn, zoomEditorOut]);

  // Compute in-file search matches whenever query, case-sensitivity, or content changes
  const findMatches = useMemo(() => {
    if (!findOpen || !findQuery) return [] as Array<{ from: number; to: number }>;
    const doc = tab.content;
    const haystack = findCaseSensitive ? doc : doc.toLowerCase();
    const needle = findCaseSensitive ? findQuery : findQuery.toLowerCase();
    if (!needle) return [];
    const results: Array<{ from: number; to: number }> = [];
    let start = 0;
    while (start <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, start);
      if (idx === -1) break;
      results.push({ from: idx, to: idx + needle.length });
      start = idx + Math.max(1, needle.length);
      if (results.length >= 2000) break;
    }
    return results;
  }, [findOpen, findQuery, findCaseSensitive, tab.content]);

  const jumpToFindMatch = useCallback(
    (index: number, matches: Array<{ from: number; to: number }>) => {
      const view = viewRef.current;
      if (!view || matches.length === 0) return;
      const wrapped = ((index % matches.length) + matches.length) % matches.length;
      const match = matches[wrapped];
      setFindMatchIndex(wrapped);
      view.dispatch({
        selection: { anchor: match.from, head: match.to },
        effects: EditorView.scrollIntoView(match.from, { y: "center" }),
      });
    },
    []
  );

  // Auto-jump to first match when search query or case toggle changes
  useEffect(() => {
    if (!findOpen || !findQuery) {
      setFindMatchIndex(0);
      return;
    }
    if (findMatches.length > 0) {
      jumpToFindMatch(0, findMatches);
    } else {
      setFindMatchIndex(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findQuery, findCaseSensitive, findOpen]);

  const openFindBar = useCallback(() => {
    const view = viewRef.current;
    if (view) {
      const sel = view.state.selection.main;
      if (!sel.empty) {
        const selected = view.state.sliceDoc(sel.from, sel.to);
        if (!selected.includes("\n") && selected.length <= 120) {
          setFindQuery(selected);
        }
      }
    }
    setFindOpen(true);
    requestAnimationFrame(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    });
  }, []);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    viewRef.current?.focus();
  }, []);

  const handleGoToDefinition = useCallback(async () => {
    const view = viewRef.current;
    const path = tabPathRef.current;
    if (!view || !path || lspStatusRef.current?.status !== "running") return;
    await flushPendingLspSync();
    const pos = offsetToLspPos(view.state.doc, view.state.selection.main.head);
    try {
      const locs = await lspDefinition(path, pos.line, pos.character);
      if (locs[0]) {
        await openFileAtLocation(locs[0].filePath, locs[0].line, locs[0].column);
      }
    } catch {
      // Ignore transient LSP errors
    }
  }, [flushPendingLspSync, openFileAtLocation]);

  const handleCopy = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (!sel.empty) {
      void navigator.clipboard?.writeText(view.state.sliceDoc(sel.from, sel.to));
    }
  }, []);

  const handleCut = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (!sel.empty) {
      void navigator.clipboard?.writeText(view.state.sliceDoc(sel.from, sel.to));
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert: "" } });
    }
  }, []);

  const handlePaste = useCallback(async () => {
    const view = viewRef.current;
    if (!view || !navigator.clipboard?.readText) return;
    try {
      const text = await navigator.clipboard.readText();
      const sel = view.state.selection.main;
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert: text } });
    } catch {
      // Clipboard read may be denied outside focused window
    }
  }, []);

  const handleSelectAll = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      selection: { anchor: 0, head: view.state.doc.length },
    });
  }, []);

  // Listen for Edit menubar & global editor commands when this tab is active
  useEffect(() => {
    const onCommand = (evt: Event) => {
      const wsState = useWorkspaceStore.getState();
      if (wsState.activeTabId !== tabIdRef.current || wsState.activeGroup !== groupRef.current) return;
      const command = (evt as CustomEvent<{ command: EditorCommand }>).detail?.command;
      const view = viewRef.current;
      if (!view || !command) return;

      switch (command) {
        case "undo":
          undo(view);
          view.focus();
          break;
        case "redo":
          redo(view);
          view.focus();
          break;
        case "cut":
          handleCut();
          view.focus();
          break;
        case "copy":
          handleCopy();
          view.focus();
          break;
        case "paste":
          void handlePaste().then(() => view.focus());
          break;
        case "selectAll":
          handleSelectAll();
          view.focus();
          break;
        case "find":
          openFindBar();
          break;
      }
    };
    window.addEventListener("buz:editor-command", onCommand);
    return () => window.removeEventListener("buz:editor-command", onCommand);
  }, [handleCopy, handleCut, handlePaste, handleSelectAll, openFindBar]);

  const handleRestartLsp = useCallback(async () => {
    const filePath = tabPathRef.current;
    if (!lspLanguageId || !filePath) return;
    try {
      await lspRestart(lspLanguageId);
      const docText = viewRef.current?.state.doc.toString() ?? tab.content;
      const status = await lspDidOpen(lspLanguageId, filePath, docText);
      if (status) {
        useLspStore.getState().setServerStatus(status);
      }
    } catch {
      // Ignore transient restart errors
    }
  }, [lspLanguageId, tab.content]);

  const handleJumpToDiagnostics = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    openLintPanel(view);
    nextDiagnostic(view);
    view.focus();
  }, []);

  const lspTitle = lspStatus
    ? lspStatus.status === "running"
      ? `LSP active: ${lspStatus.serverName} (F12 / Ctrl+Click for Go to Definition)`
      : lspStatus.installHint
        ? `LSP (${lspStatus.serverName}) not found. Install with: ${lspStatus.installHint}`
        : `LSP unavailable for ${langLabel}`
    : "";

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-background">
      {/* Floating Find in File Bar (Ctrl+F) */}
      {findOpen && (
        <div
          className="absolute left-2 right-2 top-2 z-20 flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md border border-border bg-card/95 px-2 py-1 shadow-xl backdrop-blur sm:left-auto sm:right-4"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              closeFindBar();
            }
          }}
        >
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={findInputRef}
            type="text"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (findMatches.length > 0) {
                  jumpToFindMatch(
                    findMatchIndex + (e.shiftKey ? -1 : 1),
                    findMatches
                  );
                }
              }
            }}
            placeholder="Find in file..."
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground sm:w-44"
          />
          <button
            type="button"
            onClick={() => setFindCaseSensitive((v) => !v)}
            title="Match Case"
            className={`rounded px-1 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
              findCaseSensitive
                ? "bg-foreground text-background"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            Aa
          </button>
          <span className="min-w-[44px] text-center font-mono text-[10px] text-muted-foreground">
            {findQuery
              ? findMatches.length > 0
                ? `${findMatchIndex + 1}/${findMatches.length}`
                : "0/0"
              : ""}
          </span>
          <button
            type="button"
            disabled={findMatches.length === 0}
            onClick={() => jumpToFindMatch(findMatchIndex - 1, findMatches)}
            title="Previous Match (Shift+Enter)"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={findMatches.length === 0}
            onClick={() => jumpToFindMatch(findMatchIndex + 1, findMatches)}
            title="Next Match (Enter)"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={closeFindBar}
            title="Close (Escape)"
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div ref={containerRef} className="flex-1 overflow-hidden bg-background" />
        </ContextMenuTrigger>

        <ContextMenuContent className="w-60">
          <ContextMenuItem
            onClick={askAgentAtCursor}
            className="gap-2 font-medium text-foreground"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" />
            <span className="whitespace-nowrap">
              {config?.editor.chat_language === "ar" ? "اسأل الوكيل" : "Ask Agent"}
            </span>
            <ContextMenuShortcut>Ln {cursor.line}</ContextMenuShortcut>
          </ContextMenuItem>
          {lspStatus?.status === "running" && (
            <ContextMenuItem
              onClick={() => void handleGoToDefinition()}
              className="gap-2"
            >
              <CornerDownRight className="h-3.5 w-3.5 shrink-0" />
              <span>Go to Definition</span>
              <ContextMenuShortcut>F12</ContextMenuShortcut>
            </ContextMenuItem>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onClick={handleCopy} className="gap-2">
            <Copy className="h-3.5 w-3.5" />
            <span>Copy</span>
            <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={handleCut} className="gap-2">
            <Scissors className="h-3.5 w-3.5" />
            <span>Cut</span>
            <ContextMenuShortcut>Ctrl+X</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onClick={() => void handlePaste()} className="gap-2">
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Paste</span>
            <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onClick={handleSelectAll} className="gap-2">
            <TextSelect className="h-3.5 w-3.5" />
            <span>Select All</span>
            <ContextMenuShortcut>Ctrl+A</ContextMenuShortcut>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>

      {/* Compact Live Status Bar */}
      <div className="buz-statusbar-container flex h-6 min-w-0 shrink-0 items-center justify-between gap-2 overflow-hidden border-t border-border bg-background px-2.5 font-mono text-[11px] text-muted-foreground select-none">
        <div className="flex min-w-0 shrink-0 items-center gap-2.5 whitespace-nowrap">
          <span className="shrink-0">
            Ln {cursor.line}, Col {cursor.col}
          </span>
          {cursor.selectedText.length > 0 && (
            <span>({cursor.selectedText.length} selected)</span>
          )}
          {lspStatus?.status === "running" && (
            <button
              type="button"
              onClick={handleJumpToDiagnostics}
              title="Click or press F8 to inspect errors and warnings"
              className="flex items-center gap-2 rounded px-1 transition-colors hover:bg-accent"
            >
              <span
                className={`flex items-center gap-0.5 ${
                  errorCount > 0 ? "text-red-400" : ""
                }`}
              >
                <AlertCircle className="h-3 w-3" />
                {errorCount}
              </span>
              <span
                className={`flex items-center gap-0.5 ${
                  warningCount > 0 ? "text-amber-400" : ""
                }`}
              >
                <AlertTriangle className="h-3 w-3" />
                {warningCount}
              </span>
            </button>
          )}
        </div>
        <div className="flex min-w-0 items-center justify-end gap-2.5 overflow-hidden whitespace-nowrap">
          {lspStatus && (
            <button
              type="button"
              onClick={() => void handleRestartLsp()}
              title={`${lspTitle} — Click to reconnect/restart`}
              className={`flex min-w-0 max-w-[140px] items-center gap-1 rounded px-1 transition-colors hover:bg-accent ${
                lspStatus.status === "running"
                  ? "text-emerald-400"
                  : "text-muted-foreground/70 hover:text-foreground"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  lspStatus.status === "running"
                    ? "bg-emerald-400"
                    : "bg-muted-foreground/50"
                }`}
              />
              <span className="truncate">
                {lspStatus.status === "running"
                  ? `LSP: ${lspStatus.serverName}`
                  : "LSP: off"}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={resetEditorZoom}
            title="Code font size — Ctrl+= / Ctrl+- / Ctrl+Wheel (click or Ctrl+0 to reset)"
            className={`buz-status-secondary shrink-0 rounded px-1 transition-colors hover:bg-accent hover:text-foreground ${
              editorZoomOffset !== 0 ? "text-foreground" : ""
            }`}
          >
            {fontSize}px
          </button>
          <span className="buz-status-secondary shrink-0">Spaces: {tabSize}</span>
          <span className="shrink-0">{langLabel}</span>
          <span className={`buz-status-tertiary shrink-0 ${autoSaveOn ? "text-foreground" : ""}`}>
            Auto-Save: {autoSaveOn ? "ON" : "OFF"}
          </span>
          <PluginStatusBarSlot alignment="right" />
        </div>
      </div>
    </div>
  );
}
