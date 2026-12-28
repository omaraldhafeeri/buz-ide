import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  RotateCw,
  ExternalLink,
  X,
  Monitor,
  Tablet,
  Smartphone,
  Maximize2,
  Minimize2,
  Globe,
  RectangleHorizontal,
  RectangleVertical,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { openExternalPreviewUrl } from "@/lib/preview";
import { useWorkspaceStore } from "@/store/workspaceStore";

type ViewportMode = "desktop" | "tablet" | "mobile";
type Orientation = "portrait" | "landscape";

const DEVICE_PRESETS: Record<
  Exclude<ViewportMode, "desktop">,
  { label: string; width: number; height: number }
> = {
  mobile: { label: "Mobile", width: 390, height: 844 },
  tablet: { label: "Tablet", width: 768, height: 1024 },
};

function appendCacheBuster(url: string, key: number): string {
  try {
    const u = new URL(url);
    u.searchParams.set("_buz_r", String(key));
    return u.toString();
  } catch {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}_buz_r=${key}`;
  }
}

function fallbackTitleFromUrl(url: string | null): string {
  if (!url) return "Live Preview";
  try {
    const u = new URL(url);
    const seg = u.pathname.split("/").filter(Boolean).pop();
    return seg ? decodeURIComponent(seg) : u.host;
  } catch {
    return "Live Preview";
  }
}

export function LivePreviewPanel() {
  const {
    livePreviewUrl,
    livePreviewBaseUrl,
    livePreviewPort,
    livePreviewReloadKey,
    livePreviewCssTick,
    livePreviewMaximized,
    showExplorer,
    showAgentPanel,
    showTerminal,
    openTabs,
    activeTabId,
    saveActiveFile,
    setLivePreviewUrl,
    reloadLivePreview,
    setLivePreviewMaximized,
    closeLivePreview,
  } = useWorkspaceStore();

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [urlInput, setUrlInput] = useState(livePreviewUrl ?? "");
  const [viewport, setViewport] = useState<ViewportMode>("desktop");
  const [orientation, setOrientation] = useState<Orientation>("portrait");
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [pageTitle, setPageTitle] = useState<string>("");
  const [pageFavicon, setPageFavicon] = useState<string>("");
  const [faviconError, setFaviconError] = useState(false);
  const [savedPanels, setSavedPanels] = useState<{
    explorer: boolean;
    agent: boolean;
    terminal: boolean;
  } | null>(null);

  useEffect(() => {
    setUrlInput(livePreviewUrl ?? "");
    setPageTitle("");
    setPageFavicon("");
    setFaviconError(false);
  }, [livePreviewUrl]);

  // Measure the preview canvas live so Mobile/Tablet render at true device pixel
  // dimensions and auto-fit cleanly via CSS transform scale (Chrome DevTools style).
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // Listen to <title> and <link rel="icon"> metadata posted from the previewed page
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== "object") return;
      if (e.data.type === "buz-preview-meta") {
        const nextTitle = typeof e.data.title === "string" ? e.data.title.trim() : "";
        const nextFavicon = typeof e.data.favicon === "string" ? e.data.favicon.trim() : "";
        setPageTitle(nextTitle);
        setPageFavicon(nextFavicon);
        setFaviconError(false);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // Hot CSS swap when a .css file is saved
  useEffect(() => {
    if (livePreviewCssTick === 0) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: "buz-refresh-css" },
        "*"
      );
    } catch {
      reloadLivePreview();
    }
  }, [livePreviewCssTick, reloadLivePreview]);

  // Listen to Rust "preview:changed" events (covers Coder Mode edits & any backend file write)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listen<string>("preview:changed", (event) => {
      const changedPath = (event.payload || "").toLowerCase();
      if (changedPath.endsWith(".css")) {
        try {
          iframeRef.current?.contentWindow?.postMessage(
            { type: "buz-refresh-css" },
            "*"
          );
        } catch {
          useWorkspaceStore.getState().reloadLivePreview();
        }
      } else {
        useWorkspaceStore.getState().reloadLivePreview();
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const iframeSrc = useMemo(() => {
    if (!livePreviewUrl) return null;
    return appendCacheBuster(livePreviewUrl, livePreviewReloadKey);
  }, [livePreviewUrl, livePreviewReloadKey]);

  const deviceMetrics = useMemo(() => {
    if (viewport === "desktop") {
      return {
        isDevice: false,
        width: Math.round(containerSize.width),
        height: Math.round(containerSize.height),
        scale: 1,
      };
    }
    const preset = DEVICE_PRESETS[viewport];
    const width = orientation === "portrait" ? preset.width : preset.height;
    const height = orientation === "portrait" ? preset.height : preset.width;
    const availW = Math.max(120, containerSize.width - 32);
    const availH = Math.max(120, containerSize.height - 52);
    const scale =
      containerSize.width > 0 && containerSize.height > 0
        ? Math.min(1, availW / width, availH / height)
        : 1;
    return { isDevice: true, width, height, scale };
  }, [viewport, orientation, containerSize]);

  const handleManualReload = async () => {
    const activeTab = openTabs.find((t) => t.id === activeTabId);
    if (activeTab?.dirty && activeTab.path) {
      await saveActiveFile();
    }
    reloadLivePreview();
  };

  const handleNavigate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;

    if (
      trimmed.startsWith("http://127.0.0.1:") ||
      trimmed.startsWith("http://localhost:") ||
      trimmed.startsWith("https://localhost:")
    ) {
      setLivePreviewUrl(trimmed);
      reloadLivePreview();
      return;
    }

    if (livePreviewBaseUrl) {
      const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
      const nextUrl = `${livePreviewBaseUrl}${normalized}`;
      setLivePreviewUrl(nextUrl);
      reloadLivePreview();
    }
  };

  const handleToggleExpand = () => {
    if (!livePreviewMaximized) {
      setSavedPanels({
        explorer: showExplorer,
        agent: showAgentPanel,
        terminal: showTerminal,
      });
      useWorkspaceStore.setState({
        showExplorer: false,
        showAgentPanel: false,
        showTerminal: false,
        livePreviewMaximized: true,
      });
    } else {
      useWorkspaceStore.setState({
        showExplorer: savedPanels?.explorer ?? true,
        showAgentPanel: savedPanels?.agent ?? true,
        showTerminal: savedPanels?.terminal ?? false,
        livePreviewMaximized: false,
      });
    }
  };

  const handleOpenExternal = async () => {
    if (!livePreviewUrl) return;
    try {
      await openExternalPreviewUrl(livePreviewUrl);
    } catch (err) {
      useWorkspaceStore.setState({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleClose = async () => {
    if (livePreviewMaximized && savedPanels) {
      useWorkspaceStore.setState({
        showExplorer: savedPanels.explorer,
        showAgentPanel: savedPanels.agent,
        showTerminal: savedPanels.terminal,
      });
    }
    setLivePreviewMaximized(false);
    await closeLivePreview();
  };

  const displayTitle = pageTitle || fallbackTitleFromUrl(livePreviewUrl);

  return (
    <div className="buz-preview-panel flex h-full min-w-0 flex-col overflow-hidden bg-background">
      {/* Row 1: Browser-style Tab Bar (shows <link rel="icon"> favicon & <title> from <head>) */}
      <div className="flex h-9 min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-2 pt-1 select-none">
        <div className="flex min-w-0 flex-1 items-end gap-1.5">
          <div className="flex h-8 min-w-0 max-w-[260px] items-center gap-2 rounded-t-md border border-b-0 border-border bg-card/80 px-2.5 text-xs text-foreground">
            {pageFavicon && !faviconError ? (
              <img
                src={pageFavicon}
                alt=""
                onError={() => setFaviconError(true)}
                className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain"
              />
            ) : (
              <Globe className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <span className="truncate font-medium" title={displayTitle}>
              {displayTitle}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 pb-1">
          <div className="flex items-center gap-1.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-400">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />
            <span className="buz-preview-live-text whitespace-nowrap">
              {livePreviewPort ? `Live :${livePreviewPort}` : "Live"}
            </span>
          </div>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant="ghost"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                onClick={() => void handleClose()}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Close Live Preview</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Row 2: Browser Address & Controls Toolbar */}
      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-1.5 border-b border-border bg-card/50 px-2 py-1 select-none">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 shrink-0"
              onClick={() => void handleManualReload()}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Save &amp; Reload Preview</TooltipContent>
        </Tooltip>

        <form onSubmit={handleNavigate} className="min-w-[120px] flex-1">
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="http://127.0.0.1:5500/index.html"
            aria-label="Live Preview URL"
            className="h-6 w-full rounded border border-border bg-background/80 px-2 font-mono text-[11px] text-foreground outline-none focus:border-primary/60"
          />
        </form>

        {/* True-Viewport Responsive Switcher */}
        <div className="flex shrink-0 items-center rounded border border-border/70 bg-background/40 p-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant={viewport === "desktop" ? "secondary" : "ghost"}
                className="h-5 w-5"
                onClick={() => setViewport("desktop")}
              >
                <Monitor className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Desktop (Responsive 100%)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant={viewport === "tablet" ? "secondary" : "ghost"}
                className="h-5 w-5"
                onClick={() => setViewport("tablet")}
              >
                <Tablet className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Tablet (768 × 1024)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant={viewport === "mobile" ? "secondary" : "ghost"}
                className="h-5 w-5"
                onClick={() => setViewport("mobile")}
              >
                <Smartphone className="h-3 w-3" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Mobile (390 × 844)</TooltipContent>
          </Tooltip>
          {viewport !== "desktop" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className="ml-0.5 h-5 w-5 border-l border-border/70 pl-0.5"
                  onClick={() =>
                    setOrientation((o) =>
                      o === "portrait" ? "landscape" : "portrait"
                    )
                  }
                >
                  {orientation === "portrait" ? (
                    <RectangleVertical className="h-3 w-3" />
                  ) : (
                    <RectangleHorizontal className="h-3 w-3" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Rotate ({orientation === "portrait" ? "Portrait" : "Landscape"})
              </TooltipContent>
            </Tooltip>
          )}
        </div>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant={livePreviewMaximized ? "secondary" : "ghost"}
              className="h-6 w-6 shrink-0"
              onClick={handleToggleExpand}
            >
              {livePreviewMaximized ? (
                <Minimize2 className="h-3.5 w-3.5" />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {livePreviewMaximized ? "Restore Split View" : "Maximize Preview"}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className="h-6 w-6 shrink-0"
              disabled={!livePreviewUrl}
              onClick={() => void handleOpenExternal()}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open in External Browser</TooltipContent>
        </Tooltip>
      </div>

      {/* Live Preview Canvas */}
      <div
        ref={canvasRef}
        className={`flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden ${
          deviceMetrics.isDevice ? "bg-popover p-3" : "bg-white"
        }`}
      >
        {deviceMetrics.isDevice && (
          <div className="mb-2 flex shrink-0 items-center gap-2 font-mono text-[10px] text-muted-foreground select-none">
            <span>
              {viewport === "mobile" ? "Mobile" : "Tablet"} ·{" "}
              {deviceMetrics.width} × {deviceMetrics.height}px
            </span>
            <span className="rounded bg-accent/80 px-1.5 py-0.5 text-foreground/85">
              {Math.round(deviceMetrics.scale * 100)}%
            </span>
          </div>
        )}

        {iframeSrc ? (
          deviceMetrics.isDevice ? (
            <div
              style={{
                width: Math.round(deviceMetrics.width * deviceMetrics.scale),
                height: Math.round(deviceMetrics.height * deviceMetrics.scale),
              }}
              className="shrink-0 overflow-hidden rounded-lg border border-border/80 bg-white shadow-2xl"
            >
              <iframe
                ref={iframeRef}
                key={iframeSrc}
                src={iframeSrc}
                title={displayTitle}
                style={{
                  width: deviceMetrics.width,
                  height: deviceMetrics.height,
                  transform: `scale(${deviceMetrics.scale})`,
                  transformOrigin: "top left",
                }}
                className="border-0 bg-white"
                sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
              />
            </div>
          ) : (
            <iframe
              ref={iframeRef}
              key={iframeSrc}
              src={iframeSrc}
              title={displayTitle}
              className="h-full w-full border-0 bg-white"
              sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
            />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-background text-xs text-muted-foreground">
            Starting Live Preview server...
          </div>
        )}
      </div>
    </div>
  );
}
