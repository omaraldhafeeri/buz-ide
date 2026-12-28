import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, RefreshCw, Search } from "lucide-react";
import type { SavedLlmProvider } from "@/lib/config";
import { formatModelDisplayName } from "@/lib/llm";
import { computePopoverPosition, type ViewportPopoverStyle } from "@/lib/popoverPosition";
import { cn } from "@/lib/utils";
import { useLlmStore, type DiscoveredModelEntry } from "@/store/llmStore";
import { ProviderIcon } from "@/components/ai/ProviderIcon";

interface ModelPickerPopoverProps {
  providers: SavedLlmProvider[];
  activeProviderId?: string;
  activeProviderPreset: string;
  activeModel: string;
  onSelect: (entry: DiscoveredModelEntry) => void;
  onRefresh?: () => void;
  align?: "up" | "down";
  compact?: boolean;
  placeholder?: string;
  testId?: string;
  className?: string;
}

/**
 * Compact searchable dropdown for switching LLM models across configured providers.
 * Shows a small provider icon on the left of the active model and every dropdown option.
 */
export function ModelPickerPopover({
  providers,
  activeProviderId,
  activeProviderPreset,
  activeModel,
  onSelect,
  onRefresh,
  align = "down",
  compact = false,
  placeholder = "Select a model...",
  testId = "model-picker-trigger",
  className,
}: ModelPickerPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuStyle, setMenuStyle] = useState<ViewportPopoverStyle | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const modelsByProvider = useLlmStore((s) => s.modelsByProvider);
  const refreshingAll = useLlmStore((s) => s.refreshingAll);
  const getAllDiscoveredModels = useLlmStore((s) => s.getAllDiscoveredModels);

  const allModels = useMemo(
    () => getAllDiscoveredModels(providers),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providers, modelsByProvider, getAllDiscoveredModels]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allModels;
    return allModels.filter((item) => {
      const shortName = formatModelDisplayName(item.model).toLowerCase();
      return (
        shortName.includes(q) ||
        item.model.toLowerCase().includes(q) ||
        item.providerName.toLowerCase().includes(q) ||
        item.providerPreset.toLowerCase().includes(q)
      );
    });
  }, [allModels, query]);

  const activeProvider = useMemo(() => {
    if (activeProviderId) {
      const exact = providers.find((p) => p.id === activeProviderId);
      if (exact) return exact;
    }
    return providers.find((p) => p.preset === activeProviderPreset) ?? null;
  }, [providers, activeProviderId, activeProviderPreset]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const updatePosition = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setMenuStyle(
        computePopoverPosition({
          anchorRect: rect,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          popoverWidth: 288,
          preferredSide: align,
          preferredAlign: align === "up" ? "start" : "end",
          maxHeightCap: 296,
        })
      );
    };
    updatePosition();
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !containerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, align]);

  const displayPreset = activeProvider?.preset ?? activeProviderPreset;
  const hasModel = Boolean(activeModel.trim());

  return (
    <div ref={containerRef} className={cn("relative min-w-0", className)}>
      <button
        type="button"
        data-testid={testId}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-center justify-between gap-1.5 rounded-md border border-border/80 bg-background text-left text-foreground transition-colors hover:bg-secondary/50 focus:outline-none focus:ring-1 focus:ring-ring",
          compact
            ? "h-6 w-full min-w-0 px-2 text-[11px]"
            : "h-8 w-full max-w-64 sm:w-64 px-2.5 text-xs"
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {hasModel && (
            <ProviderIcon
              preset={displayPreset}
              className={compact ? "h-3 w-3" : "h-3.5 w-3.5"}
            />
          )}
          <span
            className={cn(
              "truncate font-mono",
              !hasModel && "font-sans text-muted-foreground"
            )}
          >
            {hasModel ? formatModelDisplayName(activeModel) : placeholder}
          </span>
        </span>
        <ChevronDown
          className={cn(
            "shrink-0 text-muted-foreground transition-transform",
            compact ? "h-3 w-3" : "h-3.5 w-3.5",
            open && "rotate-180"
          )}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            data-testid={`${testId}-menu`}
            style={menuStyle ?? undefined}
            className="fixed z-[65] flex w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-2xl"
          >
            {/* Search + Refresh bar */}
            <div className="flex shrink-0 items-center gap-1.5 border-b border-border/70 px-2 py-1.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search models..."
                className="w-full min-w-0 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              {onRefresh && (
                <button
                  type="button"
                  title="Refresh models from configured providers"
                  onClick={() => onRefresh()}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  <RefreshCw
                    className={cn("h-3 w-3", refreshingAll && "animate-spin")}
                  />
                </button>
              )}
            </div>

            {/* Model list */}
            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              {providers.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11px] text-muted-foreground">
                  No providers configured yet. Add a provider in Settings → AI Mentor.
                </div>
              ) : filtered.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11px] text-muted-foreground">
                  No models match &ldquo;{query}&rdquo;.
                </div>
              ) : (
                filtered.map((item) => {
                  const isSelected =
                    item.model === activeModel &&
                    (!activeProviderId || item.providerId === activeProviderId);
                  return (
                    <button
                      key={`${item.providerId}:${item.model}`}
                      type="button"
                      title={item.model}
                      onClick={() => {
                        onSelect(item);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                        isSelected
                          ? "bg-accent/90 text-foreground"
                          : "text-foreground/90 hover:bg-secondary/70"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <ProviderIcon
                          preset={item.providerPreset}
                          className="h-3.5 w-3.5"
                        />
                        <span className="truncate font-mono text-[11px]">
                          {formatModelDisplayName(item.model)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[10px] text-muted-foreground">
                          {item.providerName}
                        </span>
                        {isSelected && (
                          <Check className="h-3 w-3 text-emerald-400" />
                        )}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
