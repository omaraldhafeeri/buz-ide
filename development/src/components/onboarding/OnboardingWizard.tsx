import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Blocks,
  Check,
  CheckCircle2,
  Code2,
  Download,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LanguageIcon } from "@/components/extensions/LanguageIcon";
import { isTauriRuntime } from "@/lib/config";
import { ExtensionEntry } from "@/lib/extensions";
import { getExtensionTypeBadge } from "@/lib/marketplaceSections";
import {
  getOnboardingExtensions,
  getOnboardingLanguages,
} from "@/lib/onboardingCatalog";
import { useDapStore } from "@/store/dapStore";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useOnboardingStore } from "@/store/onboardingStore";
import { usePluginStore } from "@/store/pluginStore";

const DEBUGGER_HINT_BY_LANG: Record<string, string> = {
  python: "Python 3 runtime + debugpy debugger",
  c: "GCC / G++ compiler + GDB debugger",
  cpp: "GCC / G++ compiler + GDB debugger",
  mingw: "GCC / G++ compiler + GDB debugger",
  java: "JDK (javac + jdb) Java debugger",
  node: "Node.js + npm runtime & debugger",
  nodejs: "Node.js + npm runtime & debugger",
  rust: "rustc + cargo + GDB / LLDB debugger",
  go: "Go compiler & toolchain",
};

function getLanguageSubtitle(ext: ExtensionEntry): string {
  const key = ext.id.toLowerCase();
  if (DEBUGGER_HINT_BY_LANG[key]) return DEBUGGER_HINT_BY_LANG[key];
  return ext.subtitle || ext.description;
}

export function OnboardingWizard() {
  const { isOpen, step, setStep, completeOnboarding } =
    useOnboardingStore();

  const {
    extensions,
    statuses,
    isLoading,
    error,
    busyIds,
    progressById,
    hasLoadedOnce,
    refreshRegistry,
    install,
  } = useExtensionsStore();

  const { getAllPlugins, customPlugins, isPluginEnabled, setPluginEnabled, installCustomPlugin } = usePluginStore();
  const [searchQuery, setSearchQuery] = useState("");
  const [previewInstalledIds, setPreviewInstalledIds] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (isOpen && !hasLoadedOnce && !isLoading) {
      void refreshRegistry();
    }
  }, [isOpen, hasLoadedOnce, isLoading, refreshRegistry]);

  useEffect(() => {
    setSearchQuery("");
  }, [step, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") completeOnboarding();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, completeOnboarding]);

  const allEntries = useMemo(() => {
    const byId = new Map<string, ExtensionEntry>();
    for (const ext of extensions) byId.set(ext.id, ext);
    for (const plugin of getAllPlugins()) {
      if (!byId.has(plugin.id)) byId.set(plugin.id, plugin);
    }
    return Array.from(byId.values());
  }, [extensions, customPlugins, getAllPlugins]);

  const languageItems = useMemo(
    () => getOnboardingLanguages(allEntries, step === 1 ? searchQuery : ""),
    [allEntries, step, searchQuery]
  );

  const extensionItems = useMemo(
    () => getOnboardingExtensions(allEntries, step === 2 ? searchQuery : ""),
    [allEntries, step, searchQuery]
  );

  if (!isOpen) return null;

  const activeItems = step === 1 ? languageItems : extensionItems;
  const hasSearch = searchQuery.trim().length > 0;

  const isItemInstalled = (ext: ExtensionEntry): boolean => {
    if (previewInstalledIds[ext.id]) return true;
    if (ext.is_plugin) return isPluginEnabled(ext.id);
    const st = statuses[ext.id];
    return Boolean(st?.buz_installed || st?.system_detected);
  };

  const handleInstallItem = async (ext: ExtensionEntry) => {
    if (ext.is_plugin) {
      if (ext.builtin_plugin || customPlugins[ext.id]) {
        await setPluginEnabled(ext.id, true);
      } else {
        await installCustomPlugin(ext);
      }
      return;
    }
    if (!isTauriRuntime()) {
      setPreviewInstalledIds((prev) => ({ ...prev, [ext.id]: true }));
      if (ext.id.toLowerCase() === "python") {
        await useDapStore.getState().installAdapter("debugpy");
      }
      return;
    }
    await install(ext);
    if (ext.id.toLowerCase() === "python") {
      await useDapStore.getState().installAdapter("debugpy");
    }
  };

  const renderCard = (ext: ExtensionEntry, isLanguage: boolean) => {
    const installed = isItemInstalled(ext);
    const busy = Boolean(busyIds[ext.id]);
    const progress = progressById[ext.id];
    const badgeLabel = isLanguage
      ? ext.version
        ? `v${ext.version}`
        : "Language"
      : getExtensionTypeBadge(ext);

    return (
      <div
        key={ext.id}
        data-testid={`onboarding-ext-${ext.id}`}
        className={`flex flex-col justify-between gap-2.5 rounded-lg border p-3 transition-colors ${
          installed
            ? "border-emerald-500/35 bg-emerald-500/5"
            : "border-border bg-background hover:bg-muted/30"
        }`}
      >
        <div className="flex items-start gap-2.5">
          <LanguageIcon id={ext.id} size="sm" className="shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="truncate text-xs font-semibold text-foreground">
                {ext.name}
              </span>
              <Badge
                variant="outline"
                className="h-4 shrink-0 px-1.5 font-mono text-[10px] text-muted-foreground"
              >
                {badgeLabel}
              </Badge>
            </div>
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
              {isLanguage
                ? getLanguageSubtitle(ext)
                : ext.subtitle || ext.description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="truncate text-[10px] text-muted-foreground">
            {busy && progress?.message
              ? progress.message
              : installed
                ? isLanguage
                  ? "Ready to run & debug"
                  : "Installed in workspace"
                : ext.publisher}
          </span>

          {installed ? (
            <Badge
              variant="outline"
              className="h-6 shrink-0 gap-1 border-emerald-500/40 bg-emerald-500/10 px-2 text-[11px] text-emerald-500"
            >
              <CheckCircle2 className="h-3 w-3" />
              Installed
            </Badge>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              data-testid={`onboarding-install-${ext.id}`}
              className="h-6 gap-1 px-2.5 text-[11px]"
              onClick={() => void handleInstallItem(ext)}
            >
              {busy ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {typeof progress?.percent === "number"
                    ? `${Math.round(progress.percent)}%`
                    : "Installing..."}
                </>
              ) : (
                <>
                  <Download className="h-3 w-3" />
                  Install
                </>
              )}
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buz IDE Quick Setup"
      data-testid="onboarding-wizard"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
    >
      <div
        data-testid="onboarding-dialog"
        className="flex h-[560px] max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              {step === 1 ? "Welcome to Buz IDE" : "Marketplace Extensions"}
            </h2>
            <p className="text-[11px] text-muted-foreground">
              {step === 1
                ? "Pick your languages — compilers and debuggers are included automatically."
                : "Browse optional extensions directly from the Buz GitHub Marketplace."}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={completeOnboarding}
            aria-label="Close Quick Setup"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Search Bar */}
        <div className="border-b border-border bg-muted/20 px-5 py-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-3 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              data-testid="onboarding-search-input"
              placeholder={
                step === 1
                  ? "Search languages (e.g. Python, C++, Java, Rust, Go)..."
                  : "Search marketplace extensions..."
              }
              aria-label={
                step === 1 ? "Search languages" : "Search extensions"
              }
              className="h-8 w-full rounded-md border border-border bg-background ps-8 pe-8 text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground/40 focus:outline-none"
            />
            {hasSearch && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                data-testid="onboarding-search-clear"
                className="absolute end-2.5 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Marketplace Grid */}
        <div
          data-testid="onboarding-scroll-body"
          className="flex-1 overflow-y-auto p-5"
        >
          {isLoading && extensions.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Loading Buz GitHub Marketplace...</span>
            </div>
          ) : error && activeItems.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <p className="max-w-sm text-xs text-muted-foreground">
                Could not load the Buz Marketplace right now. Check your
                connection and try again.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 text-xs"
                onClick={() => void refreshRegistry()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </Button>
            </div>
          ) : activeItems.length === 0 ? (
            <div
              data-testid="onboarding-empty-state"
              className="flex h-full flex-col items-center justify-center gap-2.5 text-center"
            >
              {step === 1 ? (
                <Code2 className="h-7 w-7 text-muted-foreground/60" />
              ) : (
                <Blocks className="h-7 w-7 text-muted-foreground/60" />
              )}
              <div className="space-y-1">
                <p className="text-xs font-medium text-foreground">
                  {hasSearch
                    ? `No matching ${step === 1 ? "languages" : "extensions"} found`
                    : step === 1
                      ? "No languages found in marketplace"
                      : "No optional extensions available yet"}
                </p>
                <p className="max-w-sm text-[11px] leading-relaxed text-muted-foreground">
                  {hasSearch
                    ? "Try a different keyword or clear your search filter."
                    : step === 1
                      ? "Languages published to the Buz GitHub Marketplace will appear here automatically."
                      : "New extensions published to the Buz GitHub Marketplace will appear here automatically. Built-in tools are already enabled for you."}
                </p>
              </div>
              {hasSearch ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-1 h-7 text-xs"
                  onClick={() => setSearchQuery("")}
                >
                  Clear search
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-1 h-7 gap-1.5 text-xs"
                  onClick={() => void refreshRegistry()}
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh Marketplace
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {error && (
                <div
                  role="alert"
                  className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-[11px] text-red-400"
                >
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {activeItems.map((ext) => renderCard(ext, step === 1))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border bg-muted/20 px-5 py-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="onboarding-skip-btn"
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
            onClick={completeOnboarding}
          >
            Skip for now
          </Button>

          <div className="flex items-center gap-2">
            {step === 2 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="onboarding-back-btn"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setStep(1)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </Button>
            )}

            {step === 1 ? (
              <Button
                type="button"
                size="sm"
                data-testid="onboarding-next-btn"
                className="h-8 gap-1.5 text-xs"
                onClick={() => setStep(2)}
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                data-testid="onboarding-finish-btn"
                className="h-8 gap-1.5 text-xs"
                onClick={completeOnboarding}
              >
                <Check className="h-3.5 w-3.5" />
                Get Started
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
