import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cpu, Database, Folder, Layers, MessageSquare, Wrench } from "lucide-react";
import {
  formatTokenCount,
  type CompactionStats,
  type ContextMetrics,
} from "@/lib/contextCompaction";
import { computePopoverPosition, type ViewportPopoverStyle } from "@/lib/popoverPosition";

interface ContextMeterBarProps {
  metrics: ContextMetrics;
  isStreaming: boolean;
  isArabicUi: boolean;
  hasUndoSnapshot: boolean;
  lastStats: CompactionStats | null;
  onCompact: (focusNote?: string) => void;
}

/**
 * Minimal hairline speedometer/gauge icon (open-bottom 240° arc + dynamic needle)
 * strictly following the active IDE theme tokens. Sweeps left (0%) -> right (100%).
 */
function MinimalSpeedometerIcon({
  percent,
  zone,
  className = "h-[18px] w-[18px]",
}: {
  percent: number;
  zone: ContextMetrics["zone"];
  className?: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const visualPct = clamped > 0 ? Math.max(4, clamped) : 0;

  // Center (12, 13), radius 8.5, 240° open-bottom arc: 150° (bottom-left) -> 30° (bottom-right)
  const cx = 12;
  const cy = 13;
  const arcPath = "M 4.64 17.25 A 8.5 8.5 0 1 1 19.36 17.25";

  // Dynamic needle angle: 150° at 0% -> 390° (30°) at 100%
  const needleDeg = 150 + (clamped / 100) * 240;
  const needleRad = (needleDeg * Math.PI) / 180;
  const needleLen = 5.2;
  const nx = cx + needleLen * Math.cos(needleRad);
  const ny = cy + needleLen * Math.sin(needleRad);

  const strokeClass =
    zone === "critical"
      ? "stroke-destructive"
      : zone === "warning"
      ? "stroke-amber-500"
      : "stroke-primary";

  const fillClass =
    zone === "critical"
      ? "fill-destructive"
      : zone === "warning"
      ? "fill-amber-500"
      : "fill-primary";

  return (
    <svg
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      aria-hidden="true"
    >
      {/* Subtle open-bottom track */}
      <path
        d={arcPath}
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        className="text-muted-foreground/35"
      />
      {/* Active progress arc from left (0%) to right (100%) */}
      <path
        data-testid="context-gauge-arc"
        d={arcPath}
        strokeWidth="2.0"
        strokeLinecap="round"
        pathLength={100}
        strokeDasharray={100}
        strokeDashoffset={100 - visualPct}
        className={`${strokeClass} transition-all duration-300`}
      />
      {/* Dynamic hairline needle */}
      <line
        data-testid="context-gauge-needle"
        x1={cx}
        y1={cy}
        x2={Number(nx.toFixed(2))}
        y2={Number(ny.toFixed(2))}
        strokeWidth="1.9"
        strokeLinecap="round"
        className={`${strokeClass} transition-all duration-300`}
      />
      {/* Center pivot dot */}
      <circle cx={cx} cy={cy} r="1.3" className={fillClass} />
    </svg>
  );
}

export function ContextMeterBar({
  metrics,
  isStreaming,
  isArabicUi,
  onCompact,
}: ContextMeterBarProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [focusNote, setFocusNote] = useState("");
  const [popoverStyle, setPopoverStyle] = useState<ViewportPopoverStyle | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!detailsOpen) return;
    const updatePosition = () => {
      const rect = toggleRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPopoverStyle(
        computePopoverPosition({
          anchorRect: rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          popoverWidth: 236,
          preferredSide: "up",
          preferredAlign: "end",
          maxHeightCap: 380,
        })
      );
    };
    updatePosition();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !containerRef.current?.contains(target) &&
        !panelRef.current?.contains(target)
      ) {
        setDetailsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailsOpen(false);
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [detailsOpen]);

  const zoneStyles =
    metrics.zone === "critical"
      ? {
          bar: "bg-destructive",
          dot: "bg-destructive",
          text: "text-destructive",
          pctText: "text-destructive",
        }
      : metrics.zone === "warning"
      ? {
          bar: "bg-amber-500",
          dot: "bg-amber-500",
          text: "text-amber-500 dark:text-amber-400",
          pctText: "text-amber-500 dark:text-amber-400",
        }
      : {
          bar: "bg-primary",
          dot: "bg-primary/80",
          text: "text-muted-foreground",
          pctText: "text-foreground/90",
        };

  const handleCompactClick = () => {
    if (!metrics.canCompact || isStreaming) return;
    const trimmed = focusNote.trim();
    onCompact(trimmed || undefined);
    setFocusNote("");
    setDetailsOpen(false);
  };

  const rows = [
    {
      label: isArabicUi ? "النظام" : "System",
      tokens: metrics.categories.systemTokens,
      Icon: Cpu,
    },
    {
      label: isArabicUi ? "المحادثة" : "Chat",
      tokens: metrics.categories.conversationTokens,
      Icon: MessageSquare,
    },
    {
      label: isArabicUi ? "الملفات" : "Workspace",
      tokens: metrics.categories.workspaceTokens,
      Icon: Folder,
    },
    {
      label: isArabicUi ? "الأدوات" : "Tools",
      tokens: metrics.categories.toolAndEditTokens,
      Icon: Wrench,
    },
  ];

  const compactDisabled = !metrics.canCompact || isStreaming;

  return (
    <div
      ref={containerRef}
      data-testid="context-meter-bar"
      data-zone={metrics.zone}
      className="relative flex shrink-0 items-center"
    >
      {/* Larger Speedometer Gauge Button matching Give Hint proportions + Bold % — Click-only */}
      <button
        ref={toggleRef}
        type="button"
        data-testid="context-meter-toggle"
        onClick={() => setDetailsOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={detailsOpen}
        aria-label={
          isArabicUi
            ? `امتلاء السياق ${Math.round(metrics.percentUsed)}%`
            : `Context usage ${Math.round(metrics.percentUsed)}%`
        }
        className={`group inline-flex h-[26px] shrink-0 items-center gap-1.5 bg-transparent px-1 py-0.5 transition-opacity focus:outline-none focus-visible:ring-1 focus-visible:ring-ring rounded ${
          detailsOpen ? "opacity-100" : "opacity-85 hover:opacity-100"
        }`}
      >
        <MinimalSpeedometerIcon
          percent={metrics.barWidthPercent}
          zone={metrics.zone}
          className="h-5 w-5"
        />
        <span
          data-testid="context-meter-percent"
          className={`font-mono text-[12px] font-bold leading-none ${zoneStyles.pctText}`}
        >
          {Math.round(metrics.barWidthPercent)}%
        </span>
      </button>

      {/* Compact, Clean Click-Only Context Details Popover */}
      {detailsOpen &&
        createPortal(
          <div
            ref={panelRef}
            data-testid="context-breakdown-panel"
            role="dialog"
            aria-label={isArabicUi ? "تفاصيل السياق" : "Context Details"}
            dir={isArabicUi ? "rtl" : "ltr"}
            style={popoverStyle ?? undefined}
            className="fixed z-[65] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto space-y-2 rounded-lg border border-border/90 bg-popover p-2.5 text-[10.5px] shadow-2xl"
          >
          {/* Header: Minimal Gauge Icon + Title + Status */}
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
              <MinimalSpeedometerIcon
                percent={metrics.barWidthPercent}
                zone={metrics.zone}
                className="h-3.5 w-3.5"
              />
              <span>{isArabicUi ? "السياق" : "Context"}</span>
            </span>
            <span className={`inline-flex items-center gap-1 text-[10px] font-medium ${zoneStyles.text}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${zoneStyles.dot}`} />
              {metrics.zone === "critical"
                ? isArabicUi
                  ? "مرتفع"
                  : "High"
                : metrics.zone === "warning"
                ? isArabicUi
                  ? "متوسط"
                  : "Moderate"
                : isArabicUi
                ? "سليم"
                : "Healthy"}
            </span>
          </div>

          {/* Progress Bar + Clean Database Token Line */}
          <div className="space-y-1">
            <div
              className="h-1 w-full overflow-hidden rounded-full bg-secondary"
              role="progressbar"
              aria-label={isArabicUi ? "امتلاء السياق" : "Context usage"}
              aria-valuenow={Math.round(metrics.percentUsed)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                data-testid="context-meter-fill"
                className={`h-full rounded-full transition-all duration-300 ${zoneStyles.bar}`}
                style={{ width: `${metrics.barWidthPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-1.5 text-[10px]">
              <span
                data-testid="context-meter-readout"
                className="inline-flex shrink-0 items-center gap-1 font-mono font-medium text-foreground"
              >
                <Database className="h-3 w-3 text-muted-foreground" strokeWidth={1.75} />
                <span>
                  {formatTokenCount(metrics.totalUsedTokens)} /{" "}
                  {formatTokenCount(metrics.usableWindowTokens)}
                </span>
              </span>
              <div className="flex min-w-0 items-center gap-1">
                <span
                  data-testid="context-telemetry-source"
                  data-source={metrics.isExactUsage ? "exact" : "estimate"}
                  className={`shrink-0 rounded px-1 py-0.5 font-mono text-[8.5px] font-semibold leading-none ${
                    metrics.isExactUsage
                      ? "bg-primary/15 text-primary"
                      : "bg-secondary text-muted-foreground"
                  }`}
                >
                  {metrics.isExactUsage
                    ? isArabicUi
                      ? "فعلي"
                      : "Exact"
                    : isArabicUi
                    ? "تقديري"
                    : "Est."}
                </span>
                <span className="truncate font-mono text-[9.5px] text-muted-foreground">
                  {metrics.modelLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Compact Single-Column Breakdown with Minimal Hairline Icons */}
          <div className="space-y-1 border-t border-border/50 pt-2">
            {rows.map(({ label, tokens, Icon }) => (
              <div
                key={label}
                className="flex items-center justify-between gap-2 text-[10.5px]"
              >
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Icon className="h-3 w-3 text-muted-foreground/75" strokeWidth={1.75} />
                  <span>{label}</span>
                </span>
                <span className="font-mono text-foreground">
                  {formatTokenCount(tokens)}
                </span>
              </div>
            ))}
            {metrics.cachedTokens != null && metrics.cachedTokens > 0 && (
              <div
                data-testid="context-cached-tokens"
                className="flex items-center justify-between gap-2 border-t border-border/40 pt-1 text-[10px]"
              >
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Layers className="h-3 w-3 text-primary/80" strokeWidth={1.75} />
                  <span>{isArabicUi ? "مخبأ (Cache)" : "Cached"}</span>
                </span>
                <span className="font-mono font-medium text-primary">
                  {formatTokenCount(metrics.cachedTokens)}
                </span>
              </div>
            )}
          </div>

          {/* Compact Focus Input + Compact Action */}
          <div className="flex items-center gap-1 border-t border-border/50 pt-2">
            <input
              type="text"
              data-testid="compact-focus-input"
              disabled={compactDisabled}
              value={focusNote}
              onChange={(e) => setFocusNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !compactDisabled) {
                  e.preventDefault();
                  handleCompactClick();
                }
              }}
              placeholder={
                !metrics.canCompact
                  ? isArabicUi
                    ? "يتطلب 5+ رسائل"
                    : "Need 5+ msgs"
                  : isArabicUi
                  ? "تركيز اختياري..."
                  : "Optional focus..."
              }
              className="h-6 min-w-0 flex-1 rounded border border-border/80 bg-background px-1.5 text-[10px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
            />
            <button
              type="button"
              data-testid="compact-with-focus-btn"
              disabled={compactDisabled}
              onClick={handleCompactClick}
              className="h-6 shrink-0 rounded border border-border/90 bg-secondary/80 px-2 text-[10px] font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-40"
            >
              {isArabicUi ? "ضغط" : "Compact"}
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
