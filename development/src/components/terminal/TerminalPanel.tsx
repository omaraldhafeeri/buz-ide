import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  ClipboardPaste,
  Copy,
  Plus,
  Sparkles,
  Terminal as TerminalIcon,
  TextSelect,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  listenPtyOutput,
  ptyKill,
  ptyResize,
  ptySetActive,
  ptySpawn,
  ptyWrite,
} from "@/lib/terminal";
import { isTauriRuntime } from "@/lib/config";
import { resolveCodeFontStack } from "@/lib/fonts";
import { detectTerminalLineDirection, hasArabicText } from "@/lib/terminalRtl";
import { useConfigStore } from "@/store/configStore";
import { useTerminalStore } from "@/store/terminalStore";
import { useThemeStore } from "@/store/themeStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

interface TerminalInstanceHandle {
  write: (chunk: string) => void;
  clear: () => void;
  focus: () => void;
}

interface TerminalInstanceProps {
  sessionId: string;
  title: string;
  isActive: boolean;
  rootPath: string | null;
  fontFamilySetting?: string;
  chatLanguage?: string;
  onRegister: (sessionId: string, handle: TerminalInstanceHandle | null) => void;
  onOutput: (chunk: string) => void;
  onClearOutput: () => void;
  onAskAgent: (text: string) => void;
}

function TerminalInstance({
  sessionId,
  title,
  isActive,
  rootPath,
  fontFamilySetting,
  chatLanguage,
  onRegister,
  onOutput,
  onClearOutput,
  onAskAgent,
}: TerminalInstanceProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rtlOverlayRef = useRef<HTMLDivElement | null>(null);
  const syncRtlRef = useRef<(() => void) | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const activeTheme = useThemeStore((s) => s.activeTheme);
  const onOutputRef = useRef(onOutput);
  onOutputRef.current = onOutput;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: resolveCodeFontStack(fontFamilySetting),
      theme: useThemeStore.getState().activeTheme.terminal,
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);
    try {
      fitAddon.fit();
    } catch {
      // Ignore transient zero-size layout passes
    }
    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    let rtlRaf: number | null = null;
    let lastOverlayKey = "";

    const renderRtlOverlay = () => {
      rtlRaf = null;
      const overlay = rtlOverlayRef.current;
      if (!overlay) return;
      const buf = term.buffer.active;
      // Disable overlay in alternate-screen TUI apps (vim, htop, less)
      if (buf.type === "alternate") {
        if (lastOverlayKey !== "") {
          overlay.replaceChildren();
          lastOverlayKey = "";
        }
        return;
      }

      const screenEl = el.querySelector<HTMLElement>(".xterm-screen");
      if (!screenEl || screenEl.clientHeight <= 0) return;

      const wrapperRect =
        (overlay.offsetParent as HTMLElement | null)?.getBoundingClientRect() ??
        el.getBoundingClientRect();
      const screenRect = screenEl.getBoundingClientRect();
      const offsetTop = screenRect.top - wrapperRect.top;
      const offsetLeft = screenRect.left - wrapperRect.left;
      const screenWidth = screenRect.width;
      const screenHeight = screenRect.height;
      const rowHeight = screenHeight / Math.max(1, term.rows);

      const theme = useThemeStore.getState().activeTheme.terminal;
      const bg = theme.background ?? "#09090b";
      const fg = theme.foreground ?? "#f4f4f5";
      const cursorColor = theme.cursor ?? fg;
      const selPos = term.hasSelection() ? term.getSelectionPosition() : undefined;
      const selStartY = selPos ? Math.min(selPos.start.y, selPos.end.y) : -1;
      const selEndY = selPos ? Math.max(selPos.start.y, selPos.end.y) : -1;
      const selHighlightBg = `color-mix(in srgb, ${bg} 78%, ${fg} 22%)`;

      const arabicRows: Array<{
        row: number;
        text: string;
        isCursorRow: boolean;
        isSelected: boolean;
      }> = [];
      for (let r = 0; r < term.rows; r++) {
        const absRow = buf.viewportY + r;
        const line = buf.getLine(absRow);
        if (!line) continue;
        const text = line.translateToString(true);
        if (hasArabicText(text)) {
          const isCursorRow = r === buf.cursorY && buf.viewportY === buf.baseY;
          const isSelected = selStartY >= 0 && absRow >= selStartY && absRow <= selEndY;
          arabicRows.push({ row: r, text, isCursorRow, isSelected });
        }
      }

      const key =
        arabicRows.length === 0
          ? ""
          : `${offsetTop.toFixed(1)}:${offsetLeft.toFixed(1)}:${screenWidth.toFixed(1)}:${rowHeight.toFixed(2)}:${bg}:${fg}|` +
            arabicRows
              .map((x) => `${x.row}:${x.isCursorRow ? 1 : 0}:${x.isSelected ? 1 : 0}:${x.text}`)
              .join("\n");
      if (key === lastOverlayKey) return;
      lastOverlayKey = key;

      overlay.style.top = `${offsetTop}px`;
      overlay.style.left = `${offsetLeft}px`;
      overlay.style.width = `${screenWidth}px`;
      overlay.style.height = `${screenHeight}px`;

      if (arabicRows.length === 0) {
        overlay.replaceChildren();
        return;
      }

      const frag = document.createDocumentFragment();
      for (const item of arabicRows) {
        const rowDiv = document.createElement("div");
        const dir = detectTerminalLineDirection(item.text);
        rowDiv.dir = dir;
        rowDiv.style.position = "absolute";
        rowDiv.style.left = "0";
        rowDiv.style.right = "0";
        rowDiv.style.top = `${item.row * rowHeight}px`;
        rowDiv.style.height = `${rowHeight}px`;
        rowDiv.style.lineHeight = `${rowHeight}px`;
        // Always keep 100% opaque background so disconnected xterm.js canvas glyphs underneath never bleed through
        rowDiv.style.backgroundColor = item.isSelected ? selHighlightBg : bg;
        rowDiv.style.color = fg;
        rowDiv.style.fontFamily =
          '"IBM Plex Sans Arabic", "Cascadia Mono", "JetBrains Mono", sans-serif';
        rowDiv.style.fontSize = "13px";
        rowDiv.style.whiteSpace = "pre";
        rowDiv.style.textAlign = "left";
        rowDiv.style.unicodeBidi = "plaintext";
        rowDiv.style.overflow = "hidden";
        rowDiv.textContent = item.text;

        if (item.isCursorRow) {
          const caret = document.createElement("span");
          caret.style.display = "inline-block";
          caret.style.width = "2px";
          caret.style.height = `${Math.max(11, Math.round(rowHeight * 0.72))}px`;
          caret.style.backgroundColor = cursorColor;
          caret.style.verticalAlign = "middle";
          caret.style.marginInlineStart = "2px";
          caret.className = "animate-pulse";
          rowDiv.appendChild(caret);
        }

        frag.appendChild(rowDiv);
      }
      overlay.replaceChildren(frag);
    };

    const scheduleRtlSync = () => {
      if (rtlRaf !== null) return;
      rtlRaf = requestAnimationFrame(renderRtlOverlay);
    };
    syncRtlRef.current = scheduleRtlSync;

    const renderSub = term.onRender(scheduleRtlSync);
    const scrollSub = term.onScroll(scheduleRtlSync);
    const writeSub = term.onWriteParsed(scheduleRtlSync);
    const resizeSub = term.onResize(scheduleRtlSync);
    const selSub = term.onSelectionChange(scheduleRtlSync);

    let active = true;

    onRegister(sessionId, {
      write: (chunk: string) => {
        if (!active) return;
        term.write(chunk);
        onOutputRef.current(chunk);
      },
      clear: () => {
        term.clear();
        scheduleRtlSync();
      },
      focus: () => {
        term.focus();
      },
    });

    const initPty = async () => {
      if (!isTauriRuntime()) {
        term.writeln(
          `Buz IDE ${title} (browser preview — real PTY runs in Tauri)`
        );
        return;
      }
      await ptySpawn(rootPath, term.cols, term.rows, sessionId);
    };

    void initPty().catch((err) => {
      term.writeln(`\r\n[PTY error] ${String(err)}`);
    });

    const dataSub = term.onData((data) => {
      void ptyWrite(data, sessionId);
    });

    const resizeObserver = new ResizeObserver(() => {
      if (el.clientWidth <= 0 || el.clientHeight <= 0) return;
      try {
        fitAddon.fit();
        void ptyResize(term.cols, term.rows, sessionId);
      } catch {
        // Ignore transient zero-size layout passes
      }
    });
    resizeObserver.observe(el);

    return () => {
      active = false;
      onRegister(sessionId, null);
      if (rtlRaf !== null) cancelAnimationFrame(rtlRaf);
      syncRtlRef.current = null;
      renderSub.dispose();
      scrollSub.dispose();
      writeSub.dispose();
      resizeSub.dispose();
      selSub.dispose();
      resizeObserver.disconnect();
      dataSub.dispose();
      void ptyKill(sessionId);
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
    };
  }, [sessionId, rootPath, onRegister]);

  useEffect(() => {
    if (!isActive) return;
    void ptySetActive(sessionId);
    const raf = requestAnimationFrame(() => {
      const term = xtermRef.current;
      const fitAddon = fitAddonRef.current;
      if (term && fitAddon) {
        try {
          fitAddon.fit();
          void ptyResize(term.cols, term.rows, sessionId);
        } catch {
          // Ignore transient layout passes
        }
        syncRtlRef.current?.();
        term.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isActive, sessionId]);

  useEffect(() => {
    if (xtermRef.current) {
      xtermRef.current.options.theme = activeTheme.terminal;
      syncRtlRef.current?.();
    }
  }, [activeTheme]);

  useEffect(() => {
    if (xtermRef.current) {
      xtermRef.current.options.fontFamily = resolveCodeFontStack(fontFamilySetting);
    }
  }, [fontFamilySetting]);

  return (
    <div
      className={`absolute inset-0 ${
        isActive
          ? "visible z-10 opacity-100 pointer-events-auto"
          : "invisible z-0 opacity-0 pointer-events-none"
      }`}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="relative h-full w-full overflow-hidden p-1.5">
            <div ref={containerRef} className="h-full w-full overflow-hidden" />
            <div
              ref={rtlOverlayRef}
              aria-hidden="true"
              className="pointer-events-none absolute z-10 overflow-hidden"
            />
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent
          className="w-56"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            xtermRef.current?.focus();
          }}
        >
          <ContextMenuItem
            onClick={() => {
              const sel = xtermRef.current?.getSelection() ?? "";
              if (sel) {
                void navigator.clipboard?.writeText(sel);
              }
            }}
            className="gap-2 text-xs"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Copy Selection</span>
            <ContextMenuShortcut>Ctrl+C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            onClick={async () => {
              try {
                const text = await navigator.clipboard?.readText();
                if (text) {
                  await ptyWrite(text, sessionId);
                }
              } catch {
                // Clipboard read may be unavailable outside focused window
              }
            }}
            className="gap-2 text-xs"
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>Paste</span>
            <ContextMenuShortcut>Ctrl+V</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem
            onClick={() => xtermRef.current?.selectAll()}
            className="gap-2 text-xs"
          >
            <TextSelect className="h-3.5 w-3.5" />
            <span>Select All</span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => {
              const sel = xtermRef.current?.getSelection()?.trim() ?? "";
              if (sel) {
                onAskAgent(sel);
              } else {
                const recent = useWorkspaceStore
                  .getState()
                  .terminalOutputLines.slice(-25)
                  .join("\n")
                  .trim();
                if (recent) {
                  onAskAgent(recent);
                }
              }
            }}
            className="gap-2 text-xs font-medium"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {chatLanguage === "ar"
                ? "اسأل الوكيل عن التحديد"
                : "Ask Agent about Selection"}
            </span>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => {
              xtermRef.current?.clear();
              onClearOutput();
            }}
            className="gap-2 text-xs"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Terminal</span>
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

export function TerminalPanel() {
  const { config } = useConfigStore();
  const {
    rootPath,
    toggleTerminal,
    appendTerminalOutput,
    clearTerminalOutput,
    askAgentFromTerminal,
  } = useWorkspaceStore();
  const { tabs, activeTabId, createTab, setActiveTab, closeTab, renameTab } =
    useTerminalStore();

  const instancesRef = useRef<Map<string, TerminalInstanceHandle>>(new Map());
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");

  const handleRegister = useCallback(
    (sessionId: string, handle: TerminalInstanceHandle | null) => {
      if (handle) {
        instancesRef.current.set(sessionId, handle);
      } else {
        instancesRef.current.delete(sessionId);
      }
    },
    []
  );

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let mounted = true;

    void listenPtyOutput((payload) => {
      if (!mounted) return;
      const target = instancesRef.current.get(payload.sessionId);
      if (target) {
        target.write(payload.data);
      } else {
        // Fallback: if output arrives for an unrecognized/default id, route to active tab
        const activeId = useTerminalStore.getState().activeTabId;
        instancesRef.current.get(activeId)?.write(payload.data);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
      } else {
        unlisten = fn;
      }
    });

    return () => {
      mounted = false;
      if (unlisten) unlisten();
    };
  }, []);

  const startRename = (tabId: string, currentTitle: string) => {
    setEditingTabId(tabId);
    setEditingValue(currentTitle);
  };

  const commitRename = () => {
    if (editingTabId && editingValue.trim()) {
      renameTab(editingTabId, editingValue.trim());
    }
    setEditingTabId(null);
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden bg-background">
      <div className="buz-terminal-header flex h-8 min-w-0 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-background px-2 select-none">
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isEditing = editingTabId === tab.id;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                onDoubleClick={() => startRename(tab.id, tab.title)}
                title="Double-click to rename terminal"
                className={`group flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border px-2 text-[11px] transition-colors ${
                  isActive
                    ? "border-border bg-muted font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                <TerminalIcon className="h-3 w-3 shrink-0 opacity-75" />
                {isEditing ? (
                  <input
                    autoFocus
                    value={editingValue}
                    onChange={(e) => setEditingValue(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename();
                      if (e.key === "Escape") setEditingTabId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="w-24 rounded-sm bg-background px-1 text-[11px] text-foreground outline-none ring-1 ring-border"
                  />
                ) : (
                  <span className="max-w-[120px] truncate">{tab.title}</span>
                )}
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    closeTab(tab.id);
                  }}
                  className={`ml-0.5 rounded-sm p-0.5 transition-opacity hover:bg-background/80 hover:text-foreground ${
                    isActive
                      ? "opacity-70 hover:opacity-100"
                      : "opacity-0 group-hover:opacity-70 group-hover:hover:opacity-100"
                  }`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            );
          })}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => createTab()}
                aria-label="New Terminal"
              >
                <Plus className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>New Terminal</TooltipContent>
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Badge
            variant="outline"
            className="buz-term-badge inline-flex h-5 shrink-0 font-mono text-[10px] text-muted-foreground"
          >
            UTF-8 · RTL
          </Badge>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => {
                  instancesRef.current.get(activeTabId)?.clear();
                  clearTerminalOutput();
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Clear Active Terminal</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={toggleTerminal}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Close Terminal Panel</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        {tabs.map((tab) => (
          <TerminalInstance
            key={tab.id}
            sessionId={tab.id}
            title={tab.title}
            isActive={tab.id === activeTabId}
            rootPath={rootPath}
            fontFamilySetting={config?.editor.font_family}
            chatLanguage={config?.editor.chat_language}
            onRegister={handleRegister}
            onOutput={appendTerminalOutput}
            onClearOutput={clearTerminalOutput}
            onAskAgent={askAgentFromTerminal}
          />
        ))}
      </div>
    </div>
  );
}
