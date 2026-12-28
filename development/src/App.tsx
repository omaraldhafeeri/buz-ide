import { useEffect, useRef } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HeaderToolbar } from "@/components/layout/HeaderToolbar";
import { UpdateBanner } from "@/components/layout/UpdateBanner";
import { WelcomeTab } from "@/components/layout/WelcomeTab";
import { WorkspaceLayout } from "@/components/layout/WorkspaceLayout";
import { SettingsModal } from "@/components/settings/SettingsModal";
import { NewFilePalette } from "@/components/workspace/NewFilePalette";
import { QuickOpenModal } from "@/components/workspace/QuickOpenModal";
import { SmartContextModal } from "@/components/workspace/SmartContextModal";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";
import { dispatchEditorCommand } from "@/components/editor/CodeMirrorView";
import { applyUiZoom, resolveCodeFontStack, resolveUiFontStack, resolveUiScaleRootPx } from "@/lib/fonts";
import { listenLspDiagnostics } from "@/lib/lsp";
import { getLaunchTarget } from "@/lib/updater";
import { useConfigStore } from "@/store/configStore";
import { useThemeStore } from "@/store/themeStore";
import { usePluginStore } from "@/store/pluginStore";
import { useGitStore } from "@/store/gitStore";
import { useLlmStore } from "@/store/llmStore";
import { useLspStore } from "@/store/lspStore";
import { useTodoStore } from "@/store/todoStore";
import { useUpdaterStore } from "@/store/updaterStore";
import { useOnboardingStore } from "@/store/onboardingStore";
import { useMcpStore } from "@/store/mcpStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

export default function App() {
  const {
    config,
    initConfig,
    toggleSettings,
    zoomEditorIn,
    zoomEditorOut,
    resetEditorZoom,
    zoomUiIn,
    zoomUiOut,
    resetUiZoom,
  } = useConfigStore();
  const {
    rootPath,
    openTabs,
    error,
    clearError,
    setRunMode,
    openNewFilePalette,
    openQuickOpen,
    openSearchPanel,
    openFilePicker,
    openFolder,
    openFile,
    saveActiveFile,
    saveAllDirtyFiles,
    autoSaveDirtyFiles,
    selectSidebarView,
    toggleTerminal,
    splitEditor,
    focusGroup,
  } = useWorkspaceStore();
  const checkSilently = useUpdaterStore((s) => s.checkSilently);
  const initThemes = useThemeStore((s) => s.initThemes);
  const initPlugins = usePluginStore((s) => s.initPlugins);
  const lastPluginNotice = usePluginStore((s) => s.lastNotice);
  const clearPluginNotice = usePluginStore((s) => s.clearNotice);
  const refreshAllProviders = useLlmStore((s) => s.refreshAllProviders);

  const windowFocusedRef = useRef(
    typeof document !== "undefined" ? document.hasFocus() : true
  );

  useEffect(() => {
    void initConfig();
    void initThemes();
    void initPlugins();
    void useMcpStore.getState().loadServers();
    const ob = useOnboardingStore.getState();
    if (!ob.completed) {
      ob.openWizard(1);
    }
  }, [initConfig, initThemes, initPlugins]);

  useEffect(() => {
    if (!lastPluginNotice) return;
    const timer = window.setTimeout(() => clearPluginNotice(), 3600);
    return () => window.clearTimeout(timer);
  }, [lastPluginNotice, clearPluginNotice]);

  // Listen for live LSP diagnostics pushed from the Rust backend
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listenLspDiagnostics((evt) => {
      useLspStore.getState().setDiagnostics(evt.filePath, evt.diagnostics);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  // Handle CLI launch target (`buz .`, `buz main.py`, or "Open with Buz IDE" OS context menu)
  useEffect(() => {
    void (async () => {
      const target = await getLaunchTarget();
      if (!target) return;
      if (target.kind === "folder") {
        await openFolder(target.path);
      } else {
        await openFile(target.path);
      }
    })();
  }, [openFolder, openFile]);

  // Reload workspace-scoped .buz/mcp.json whenever workspace root changes
  useEffect(() => {
    void useMcpStore.getState().loadServers();
  }, [rootPath]);

  // Silent background auto-updater check shortly after startup
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void checkSilently();
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [checkSilently]);

  useEffect(() => {
    if (config?.run.default_mode) {
      setRunMode(config.run.default_mode);
    }
  }, [config?.run.default_mode, setRunMode]);

  // Automatically refresh models from configured providers whenever Buz IDE opens
  const providersKey = JSON.stringify(
    (config?.llm.providers ?? []).map((p) => `${p.id}:${p.base_url}`)
  );
  useEffect(() => {
    const list = config?.llm.providers ?? [];
    if (list.length > 0) {
      void refreshAllProviders(list);
    }
  }, [providersKey, refreshAllProviders]);

  // Apply bundled/custom UI & Code fonts and UI scale globally
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--buz-ui-font", resolveUiFontStack(config?.editor.ui_font_family));
    root.style.setProperty("--buz-code-font", resolveCodeFontStack(config?.editor.font_family));
    root.style.fontSize = `${resolveUiScaleRootPx(config?.editor.ui_scale)}px`;
    void applyUiZoom(config?.editor.ui_zoom);
  }, [
    config?.editor.ui_font_family,
    config?.editor.font_family,
    config?.editor.ui_scale,
    config?.editor.ui_zoom,
  ]);

  // Track Window Focus for the Stuck Escalation Timer & Git Status Auto-Refresh
  useEffect(() => {
    const onFocus = () => {
      windowFocusedRef.current = true;
      if (useWorkspaceStore.getState().rootPath) {
        void useGitStore.getState().refresh();
      }
    };
    const onBlur = () => {
      windowFocusedRef.current = false;
    };
    const onVisibility = () => {
      windowFocusedRef.current = !document.hidden && document.hasFocus();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Silent background auto-save governed by config.json
  useEffect(() => {
    if (!config?.editor.auto_save_background) return;
    const intervalMs = Math.max(
      5000,
      Math.round((config.editor.auto_save_interval_minutes || 1) * 60 * 1000)
    );
    const id = window.setInterval(() => {
      void autoSaveDirtyFiles();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [
    config?.editor.auto_save_background,
    config?.editor.auto_save_interval_minutes,
    autoSaveDirtyFiles,
  ]);

  // Dual Idle Timers: (1) Auto-Sync Diff after idle + Dirty Flag, (2) Stuck Escalation gated by Window Focus
  useEffect(() => {
    if (!config) return;
    const syncIdleMs = Math.max(
      10_000,
      Math.round(config.timers.auto_sync_idle_minutes * 60 * 1000)
    );
    const stuckThresholdMs = Math.max(
      15_000,
      Math.round(config.timers.stuck_split_idle_minutes * 60 * 1000)
    );
    const maxSplits = config.timers.max_sub_splits_per_task;
    const requireFocus = config.timers.require_window_focus;

    const TICK_MS = 5000;
    const id = window.setInterval(() => {
      const ws = useWorkspaceStore.getState();
      const todo = useTodoStore.getState();
      if (todo.tasks.length === 0) return;

      // 1. Auto-Sync Diff Timer (triggers only when Dirty Flag is true and user is idle)
      const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId);
      if (activeTab && ws.lastEditedAt) {
        const lastSnapshot = todo.syncedSnapshots[activeTab.id] ?? "";
        const isDirtyForSync = lastSnapshot !== activeTab.content;
        const idleDuration = Date.now() - ws.lastEditedAt;
        if (isDirtyForSync && idleDuration >= syncIdleMs && !todo.isSyncing) {
          void todo.syncNow();
        }
      }

      // 2. Stuck Escalation Timer (accumulates only when window has focus if required)
      if (!requireFocus || windowFocusedRef.current) {
        todo.tickStuckTimer(TICK_MS, stuckThresholdMs, maxSplits);
      }
    }, TICK_MS);

    return () => window.clearInterval(id);
  }, [config]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (!e.shiftKey && (key === "," || e.code === "Comma")) {
        e.preventDefault();
        toggleSettings();
      } else if (!e.shiftKey && (e.key === "`" || e.code === "Backquote")) {
        e.preventDefault();
        toggleTerminal();
      } else if (e.shiftKey && (key === "e" || e.code === "KeyE")) {
        e.preventDefault();
        selectSidebarView("explorer");
      } else if (e.shiftKey && (key === "f" || e.code === "KeyF")) {
        e.preventDefault();
        openSearchPanel();
      } else if (e.shiftKey && (key === "g" || e.code === "KeyG")) {
        e.preventDefault();
        selectSidebarView("git");
      } else if (!e.shiftKey && (e.key === "\\" || e.code === "Backslash")) {
        if (useWorkspaceStore.getState().openTabs.length > 0) {
          e.preventDefault();
          splitEditor("horizontal");
        }
      } else if (!e.shiftKey && (e.key === "1" || e.code === "Digit1")) {
        if (useWorkspaceStore.getState().splitDirection !== "none") {
          e.preventDefault();
          focusGroup("primary");
        }
      } else if (!e.shiftKey && (e.key === "2" || e.code === "Digit2")) {
        if (useWorkspaceStore.getState().splitDirection !== "none") {
          e.preventDefault();
          focusGroup("secondary");
        }
      } else if (!e.shiftKey && (key === "f" || e.code === "KeyF")) {
        const s = useWorkspaceStore.getState();
        const active = s.openTabs.find((t) => t.id === s.activeTabId);
        if (active && active.kind !== "extension" && active.kind !== "git-diff") {
          e.preventDefault();
          dispatchEditorCommand("find");
        }
      } else if (e.shiftKey && (key === "x" || e.code === "KeyX")) {
        e.preventDefault();
        selectSidebarView("extensions");
      } else if (!e.shiftKey && (key === "p" || e.code === "KeyP")) {
        const s = useWorkspaceStore.getState();
        const modalBlocking =
          useConfigStore.getState().settingsOpen ||
          useOnboardingStore.getState().isOpen;
        if (!modalBlocking && (s.rootPath || s.openTabs.length > 0)) {
          e.preventDefault();
          openQuickOpen();
        }
      } else if (!e.shiftKey && (key === "n" || e.code === "KeyN")) {
        const modalBlocking =
          useConfigStore.getState().settingsOpen ||
          useOnboardingStore.getState().isOpen;
        if (!modalBlocking) {
          e.preventDefault();
          openNewFilePalette();
        }
      } else if (!e.shiftKey && (key === "o" || e.code === "KeyO")) {
        e.preventDefault();
        void openFilePicker();
      } else if (e.shiftKey && (key === "s" || e.code === "KeyS")) {
        e.preventDefault();
        void saveAllDirtyFiles();
      } else if (!e.shiftKey && (key === "s" || e.code === "KeyS")) {
        e.preventDefault();
        void saveActiveFile();
      } else if (
        e.shiftKey &&
        (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd")
      ) {
        e.preventDefault();
        void zoomUiIn();
      } else if (
        e.shiftKey &&
        (e.key === "_" || e.key === "-" || e.code === "Minus" || e.code === "NumpadSubtract")
      ) {
        e.preventDefault();
        void zoomUiOut();
      } else if (
        e.shiftKey &&
        (e.key === ")" || e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")
      ) {
        e.preventDefault();
        void resetUiZoom();
      } else if (
        !e.shiftKey &&
        (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd")
      ) {
        e.preventDefault();
        zoomEditorIn();
      } else if (
        !e.shiftKey &&
        (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract")
      ) {
        e.preventDefault();
        zoomEditorOut();
      } else if (
        !e.shiftKey &&
        (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")
      ) {
        e.preventDefault();
        resetEditorZoom();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    openNewFilePalette,
    openQuickOpen,
    openSearchPanel,
    openFilePicker,
    saveActiveFile,
    saveAllDirtyFiles,
    selectSidebarView,
    toggleTerminal,
    splitEditor,
    focusGroup,
    toggleSettings,
    zoomEditorIn,
    zoomEditorOut,
    resetEditorZoom,
    zoomUiIn,
    zoomUiOut,
    resetUiZoom,
  ]);

  const isEmptyState = !rootPath && openTabs.length === 0;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
        <HeaderToolbar />
        <UpdateBanner />

        {error && (
          <div className="flex items-center justify-between border-b border-destructive/40 bg-destructive/15 px-3 py-1.5 text-xs text-destructive">
            <span className="truncate">{error}</span>
            <button
              onClick={clearError}
              className="ms-3 underline hover:opacity-80"
            >
              Dismiss
            </button>
          </div>
        )}

        {isEmptyState ? <WelcomeTab /> : <WorkspaceLayout />}
        <SettingsModal />
        <NewFilePalette />
        <QuickOpenModal />
        <SmartContextModal />
        <OnboardingWizard />
        {lastPluginNotice && (
          <div
            data-testid="plugin-notice-toast"
            className="fixed bottom-9 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-2.5 rounded-lg border border-border bg-popover px-3.5 py-2 text-xs text-popover-foreground shadow-xl"
          >
            <span className="font-semibold text-foreground">{lastPluginNotice.pluginName}:</span>
            <span>{lastPluginNotice.text}</span>
            <button
              type="button"
              onClick={clearPluginNotice}
              className="ml-1 text-muted-foreground hover:text-foreground"
            >
              ×
            </button>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
