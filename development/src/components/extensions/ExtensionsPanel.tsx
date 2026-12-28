import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Blocks,
  ChevronDown,
  ChevronRight,
  Download,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { LanguageIcon } from "@/components/extensions/LanguageIcon";
import {
  ExtensionEntry,
  filterExtensions,
  formatProgressLabel,
  InstallProgressEvent,
} from "@/lib/extensions";
import {
  getModifiedSettingKeys,
  resolveExtensionSettingsSchema,
} from "@/lib/extensionSettings";
import {
  filterByMarketplaceCategory,
  MarketplaceCategoryFilter,
  MarketplaceExtensionItem,
  partitionExtensionsForSidebar,
  shouldSectionBeOpen,
} from "@/lib/marketplaceSections";
import { useConfigStore } from "@/store/configStore";
import { useExtensionsStore } from "@/store/extensionsStore";
import { usePluginStore } from "@/store/pluginStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

const CATEGORY_FILTERS: Array<{ id: MarketplaceCategoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "language", label: "Languages" },
  { id: "agent", label: "Agents" },
  { id: "theme", label: "Themes" },
  { id: "tool", label: "UI Tools" },
];

const SAMPLE_PLUGIN_JSON = JSON.stringify(
  {
    id: "rocket-launcher",
    name: "Rocket Launcher",
    subtitle: "Custom Toolbar Plug-in",
    category: "tool",
    version: "1.0.0",
    description: "Adds a custom Rocket button to the top toolbar that triggers an instant notification.",
    contributes: {
      commands: [
        {
          id: "rocket.launch",
          title: "Launch Rocket",
          action: "buz.notify",
          payload: "Rocket launched from custom UI plug-in!",
        },
      ],
      toolbarButtons: [
        {
          id: "rocket-btn",
          command: "rocket.launch",
          title: "Launch Rocket",
          icon: "rocket",
          location: "header-right",
          order: 30,
          when: "always",
        },
      ],
    },
  },
  null,
  2
);

const SAMPLE_AGENT_PLUGIN_JSON = JSON.stringify(
  {
    id: "docs-writer-agent",
    name: "Docs Writer Agent",
    subtitle: "Custom Agent Mode + Sub-Agents",
    category: "agent",
    description:
      "Adds a Docs Writer agent mode with 2 read-only sub-agents for API & Example drafting.",
    contributes: {
      agentModes: [
        {
          id: "docs-writer",
          name: "Docs Writer",
          shortName: "Docs",
          description: "Generates concise README & API docs via 2 sub-agents",
          icon: "bookmark",
          baseEngine: "mentor",
          defaultPermission: "read_only",
          supportsSubAgents: true,
          maxSubAgents: 2,
          systemPrompt:
            "Produce clear, accurate API documentation and runnable usage examples.",
          quickActions: [
            {
              label: "Draft API Docs",
              prompt:
                "Summarize exported functions and write concise API documentation for the active file.",
            },
          ],
          subAgents: [
            {
              id: "signature-reader",
              name: "API Signature Reader",
              role: "Extracts public types & exports",
              icon: "code",
              permissionScope: "read_only",
              systemPrompt: "Extract function signatures and parameter types.",
            },
            {
              id: "example-author",
              name: "Example Author",
              role: "Writes minimal runnable snippets",
              icon: "sparkles",
              permissionScope: "read_only",
              systemPrompt: "Draft concise, verified usage examples.",
            },
          ],
        },
      ],
    },
  },
  null,
  2
);

function ExtensionRow({
  item,
  isSelected,
  busy,
  progress,
  modifiedSettingsCount,
  onSelect,
  onPin,
  onInstall,
  onCancelInstall,
  onUninstall,
  onTogglePlugin,
  onDeletePlugin,
  onOpenSettings,
}: {
  item: MarketplaceExtensionItem;
  isSelected: boolean;
  busy: boolean;
  progress?: InstallProgressEvent;
  modifiedSettingsCount: number;
  onSelect: () => void;
  onPin: () => void;
  onInstall: () => void;
  onCancelInstall: () => void;
  onUninstall: () => void;
  onTogglePlugin: () => void;
  onDeletePlugin: () => void;
  onOpenSettings: () => void;
}) {
  const { ext } = item;
  const isInstalling = busy && Boolean(progress);
  const barPercent = progress?.percent ?? null;
  const isDisabledInPlace = item.isInstalled && item.isPlugin && !item.isEnabled;

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`extension-card-${ext.id}`}
      data-section={item.section}
      onClick={onSelect}
      onDoubleClick={onPin}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`group cursor-pointer border-b border-border/40 px-3 py-2.5 transition-colors ${
        isSelected ? "bg-secondary/70" : "hover:bg-secondary/40"
      } ${isDisabledInPlace ? "opacity-75" : ""}`}
    >
      <div className="flex items-start gap-2.5">
        <LanguageIcon id={ext.id} size="sm" className="mt-0.5" />

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="truncate text-xs font-semibold text-foreground">
              {ext.name}
            </span>
            <span className="shrink-0 rounded border border-border/70 bg-secondary/75 px-1.5 py-[1px] text-[9.5px] font-medium leading-tight text-muted-foreground">
              {item.typeBadge}
            </span>
            {item.isCustomPlugin && (
              <span className="shrink-0 rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-[1px] text-[9.5px] font-medium leading-tight text-blue-600 dark:text-blue-400">
                Custom
              </span>
            )}
            {isDisabledInPlace && (
              <span
                data-testid={`extension-disabled-badge-${ext.id}`}
                className="shrink-0 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-[1px] text-[9.5px] font-medium leading-tight text-amber-600 dark:text-amber-400"
              >
                Disabled
              </span>
            )}
          </div>
          {!(item.isCustomPlugin && ext.publisher === "Custom Plug-in") && (
            <div className="truncate text-[10px] text-muted-foreground/85">
              {ext.publisher}
            </div>
          )}
          <p className="mt-1 line-clamp-1 text-[11px] leading-snug text-muted-foreground">
            {ext.description}
          </p>

          {isInstalling && progress ? (
            <div
              className="mt-2 space-y-1.5"
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[10px] text-foreground/90">
                  {formatProgressLabel(progress)}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={onCancelInstall}
                  className="h-5 w-5 shrink-0 text-muted-foreground hover:text-destructive"
                  title="Cancel installation"
                >
                  <X className="h-3 w-3" />
                </Button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                <div
                  className={`h-full rounded-full bg-foreground transition-all duration-150 ${
                    barPercent === null ? "w-1/3 animate-pulse" : ""
                  }`}
                  style={
                    barPercent !== null
                      ? { width: `${Math.max(4, barPercent)}%` }
                      : undefined
                  }
                />
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground/80">
                v{ext.version}
              </span>

              <div
                className="flex shrink-0 items-center gap-1"
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {item.section === "marketplace" ? (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={busy}
                    data-testid={
                      item.isPlugin
                        ? `plugin-install-${ext.id}`
                        : `extension-install-${ext.id}`
                    }
                    onClick={onInstall}
                    className="h-6 gap-1 px-2 text-[11px]"
                    title={`Install ${ext.name}`}
                  >
                    {busy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Download className="h-3 w-3" />
                    )}
                    Install
                  </Button>
                ) : item.isBuiltInDefault ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`extension-settings-btn-${ext.id}`}
                      onClick={onOpenSettings}
                      className="relative h-6 w-6 text-muted-foreground hover:text-foreground"
                      title={`${ext.name} Settings`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {modifiedSettingsCount > 0 && (
                        <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant={item.isEnabled ? "secondary" : "default"}
                      data-testid={`plugin-toggle-${ext.id}`}
                      onClick={onTogglePlugin}
                      className="h-6 gap-1 px-2 text-[10.5px]"
                      title={item.isEnabled ? `Disable ${ext.name}` : `Enable ${ext.name}`}
                    >
                      <Power className="h-3 w-3" />
                      {item.isEnabled ? "Disable" : "Enable"}
                    </Button>
                  </>
                ) : item.isOptionalMarketplacePlugin ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`extension-settings-btn-${ext.id}`}
                      onClick={onOpenSettings}
                      className="relative h-6 w-6 text-muted-foreground hover:text-foreground"
                      title={`${ext.name} Settings`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {modifiedSettingsCount > 0 && (
                        <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" />
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`plugin-uninstall-${ext.id}`}
                      onClick={ext.builtin_plugin ? onTogglePlugin : onDeletePlugin}
                      className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      title={`Uninstall ${ext.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : item.isCustomPlugin ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`extension-settings-btn-${ext.id}`}
                      onClick={onOpenSettings}
                      className="relative h-6 w-6 text-muted-foreground hover:text-foreground"
                      title={`${ext.name} Settings`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {modifiedSettingsCount > 0 && (
                        <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" />
                      )}
                    </Button>
                    <Button
                      size="sm"
                      variant={item.isEnabled ? "secondary" : "default"}
                      data-testid={`plugin-toggle-${ext.id}`}
                      onClick={onTogglePlugin}
                      className="h-6 gap-1 px-2 text-[10.5px]"
                      title={item.isEnabled ? `Disable ${ext.name}` : `Enable ${ext.name}`}
                    >
                      <Power className="h-3 w-3" />
                      {item.isEnabled ? "Disable" : "Enable"}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`plugin-delete-${ext.id}`}
                      onClick={onDeletePlugin}
                      className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      title={`Delete ${ext.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </>
                ) : item.buzInstalled ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`extension-settings-btn-${ext.id}`}
                      onClick={onOpenSettings}
                      className="relative h-6 w-6 text-muted-foreground hover:text-foreground"
                      title={`${ext.name} Settings`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {modifiedSettingsCount > 0 && (
                        <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" />
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={busy}
                      onClick={onUninstall}
                      className="h-6 w-6 text-muted-foreground hover:text-destructive"
                      title="Uninstall"
                    >
                      {busy ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </>
                ) : (
                  <>
                    <span
                      title="Detected on your system — ready to run. Click card for optional Portable install."
                      className="inline-flex h-5 items-center rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
                    >
                      System
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      data-testid={`extension-settings-btn-${ext.id}`}
                      onClick={onOpenSettings}
                      className="relative h-6 w-6 text-muted-foreground hover:text-foreground"
                      title={`${ext.name} Settings`}
                    >
                      <Settings className="h-3.5 w-3.5" />
                      {modifiedSettingsCount > 0 && (
                        <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500" />
                      )}
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ExtensionsPanel() {
  const { config, configPath } = useConfigStore();
  const { openFile, openExtensionTab, activeTabId } = useWorkspaceStore();
  const {
    extensions,
    statuses,
    settingsById,
    searchQuery,
    isLoading,
    busyIds,
    progressById,
    error,
    hasLoadedOnce,
    setSearchQuery,
    refreshRegistry,
    install,
    cancelInstall,
    uninstall,
    clearError,
  } = useExtensionsStore();

  const {
    disabledIds,
    enabledOptionalIds,
    customPlugins,
    getAllPlugins,
    isPluginEnabled,
    setPluginEnabled,
    installCustomPlugin,
    deleteCustomPlugin,
    quarantinedPlugins,
    dismissQuarantinedPlugin,
  } = usePluginStore();

  // Installed & Built-in start collapsed so Marketplace is immediately front-and-center
  const [installedOpen, setInstalledOpen] = useState(false);
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const [marketplaceOpen, setMarketplaceOpen] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<MarketplaceCategoryFilter>("all");
  const [showInstaller, setShowInstaller] = useState(false);
  const [pluginJson, setPluginJson] = useState("");
  const [installFeedback, setInstallFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const registryUrl = config?.extensions?.registry_url ?? "";
  const canConfigureRegistry = Boolean(
    configPath && !configPath.startsWith("browser-preview")
  );

  useEffect(() => {
    if (!hasLoadedOnce) {
      void refreshRegistry();
    }
  }, [hasLoadedOnce, refreshRegistry]);

  // Merge UI plug-ins with toolchain extensions (deduplicating by id)
  void disabledIds;
  void enabledOptionalIds;
  void customPlugins;
  const uiPlugins = getAllPlugins();
  const pluginIdSet = new Set(uiPlugins.map((p) => p.id));
  const combinedExtensions: ExtensionEntry[] = [
    ...uiPlugins,
    ...extensions.filter((e) => !pluginIdSet.has(e.id)),
  ];

  const hasActiveSearch = searchQuery.trim().length > 0;
  const searchMatched = filterExtensions(combinedExtensions, searchQuery);
  const categoryMatched = filterByMarketplaceCategory(searchMatched, categoryFilter);
  const sections = partitionExtensionsForSidebar(
    categoryMatched,
    statuses,
    isPluginEnabled
  );

  const showInstalledBody = shouldSectionBeOpen(
    installedOpen,
    hasActiveSearch,
    sections.installed.length
  );
  const showBuiltInBody = shouldSectionBeOpen(
    builtInOpen,
    hasActiveSearch,
    sections.builtIn.length
  );
  const showMarketplaceBody = shouldSectionBeOpen(
    marketplaceOpen,
    hasActiveSearch,
    sections.marketplace.length
  );

  const handleInstallCustomPlugin = async () => {
    setInstallFeedback(null);
    const trimmed = pluginJson.trim();
    if (!trimmed) {
      setInstallFeedback({ kind: "error", text: "Paste a valid plug-in JSON manifest first." });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      setInstallFeedback({
        kind: "error",
        text: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }
    const res = await installCustomPlugin(parsed);
    if (!res.ok) {
      setInstallFeedback({
        kind: "error",
        text: (res.errors ?? ["Plug-in validation failed."]).join(" "),
      });
      return;
    }
    setInstalledOpen(true);
    setInstallFeedback({
      kind: "ok",
      text: `Installed "${res.plugin?.name}" and activated its contributions.`,
    });
  };

  const renderRow = (item: MarketplaceExtensionItem) => {
    const { ext } = item;
    return (
      <ExtensionRow
        key={ext.id}
        item={item}
        isSelected={activeTabId === `ext:${ext.id}`}
        busy={Boolean(busyIds[ext.id])}
        progress={progressById[ext.id]}
        modifiedSettingsCount={
          getModifiedSettingKeys(
            resolveExtensionSettingsSchema(ext),
            settingsById[ext.id]
          ).length
        }
        onSelect={() => openExtensionTab(ext.id, ext.name, false, "details")}
        onPin={() => openExtensionTab(ext.id, ext.name, true, "details")}
        onInstall={() => {
          if (ext.is_plugin) {
            if (ext.builtin_plugin || customPlugins[ext.id]) {
              void setPluginEnabled(ext.id, true);
            } else {
              void installCustomPlugin(ext);
            }
          } else {
            void install(ext);
          }
        }}
        onCancelInstall={() => void cancelInstall(ext.id)}
        onUninstall={() => void uninstall(ext.id)}
        onTogglePlugin={() => void setPluginEnabled(ext.id, !item.isEnabled)}
        onDeletePlugin={() => void deleteCustomPlugin(ext.id)}
        onOpenSettings={() => openExtensionTab(ext.id, ext.name, true, "settings")}
      />
    );
  };

  return (
    <div
      data-testid="extensions-panel"
      className="flex h-full min-w-0 flex-col overflow-hidden bg-background select-none"
    >
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border/60 px-3">
        <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Extensions
        </span>
        <div className="flex items-center gap-0.5">
          <Button
            variant={showInstaller ? "secondary" : "ghost"}
            size="icon"
            data-testid="open-custom-plugin-installer"
            onClick={() => {
              setShowInstaller((v) => !v);
              setInstallFeedback(null);
            }}
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            title="Install Custom UI Plug-in (JSON)"
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            disabled={isLoading}
            onClick={() => void refreshRegistry()}
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            title="Refresh Extensions"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Inline Custom UI Plug-in Installer */}
      {showInstaller && (
        <div
          data-testid="custom-plugin-installer"
          className="border-b border-border/60 bg-secondary/30 p-2.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-foreground">
              Install UI Plug-in (JSON)
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-testid="load-sample-plugin-btn"
                onClick={() => {
                  setPluginJson(SAMPLE_PLUGIN_JSON);
                  setInstallFeedback(null);
                }}
                className="text-[10.5px] text-blue-600 hover:underline dark:text-blue-400"
              >
                UI Sample
              </button>
              <button
                type="button"
                data-testid="load-sample-agent-plugin-btn"
                onClick={() => {
                  setPluginJson(SAMPLE_AGENT_PLUGIN_JSON);
                  setInstallFeedback(null);
                }}
                className="text-[10.5px] text-blue-600 hover:underline dark:text-blue-400"
              >
                Agent Sample
              </button>
            </div>
          </div>
          <textarea
            data-testid="custom-plugin-json-input"
            value={pluginJson}
            onChange={(e) => setPluginJson(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder='{"id": "my-plugin", "name": "My Plug-in", "contributes": { ... }}'
            className="w-full rounded border border-border bg-background p-2 font-mono text-[10px] leading-snug text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {installFeedback && (
            <div
              data-testid="custom-plugin-feedback"
              className={`rounded border px-2 py-1 text-[10.5px] ${
                installFeedback.kind === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400"
              }`}
            >
              {installFeedback.text}
            </div>
          )}
          <div className="flex justify-end gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setShowInstaller(false)}
              className="h-6 px-2 text-[10.5px]"
            >
              Close
            </Button>
            <Button
              size="sm"
              data-testid="install-custom-plugin-submit"
              onClick={() => void handleInstallCustomPlugin()}
              className="h-6 px-2.5 text-[10.5px]"
            >
              Install Plug-in
            </Button>
          </div>
        </div>
      )}

      {/* Quarantined Plugin Alert Banner */}
      {quarantinedPlugins.length > 0 && (
        <div
          data-testid="quarantined-plugins-banner"
          className="border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-2 space-y-1.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-500">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {quarantinedPlugins.length} invalid plug-in{quarantinedPlugins.length > 1 ? "s" : ""} quarantined
            </span>
          </div>
          {quarantinedPlugins.map((q) => (
            <div
              key={q.id}
              className="flex items-start justify-between gap-2 rounded bg-background/60 px-2 py-1 text-[10px]"
            >
              <div className="min-w-0">
                <div className="font-mono font-medium text-foreground truncate">{q.id}</div>
                <div className="text-muted-foreground line-clamp-2">{q.errors[0]}</div>
              </div>
              <button
                type="button"
                onClick={() => void dismissQuarantinedPlugin(q.id)}
                className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-amber-500 hover:bg-amber-500/20"
              >
                Clean
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Search & Category Filter Pills */}
      <div className="space-y-2 border-b border-border/60 p-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-testid="marketplace-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Extensions in Marketplace..."
            className="h-7 bg-secondary/40 ps-8 pe-7 text-xs placeholder:text-muted-foreground/70"
          />
          {hasActiveSearch && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute top-1/2 end-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              title="Clear search"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div
          data-testid="marketplace-category-filters"
          className="flex flex-wrap items-center gap-1"
        >
          {CATEGORY_FILTERS.map((cat) => {
            const active = categoryFilter === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                data-testid={`filter-cat-${cat.id}`}
                onClick={() => setCategoryFilter(cat.id)}
                className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                  active
                    ? "bg-foreground text-background"
                    : "bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between border-b border-red-500/40 bg-red-500/10 px-3 py-1.5 text-[11px] text-red-600 dark:text-red-400">
          <span className="truncate">{error}</span>
          <button onClick={clearError} className="ms-2 underline">
            Dismiss
          </button>
        </div>
      )}

      <ScrollArea className="flex-1">
        {/* 1. INSTALLED section (user-installed toolchains, optional plug-ins, custom/Creator plug-ins) — collapsed by default */}
        <div className="border-b border-border/50" data-testid="section-installed">
          <button
            type="button"
            data-testid="section-toggle-installed"
            aria-expanded={showInstalledBody}
            onClick={() => setInstalledOpen((v) => !v)}
            className="flex w-full items-center gap-1.5 py-1.5 pl-2.5 pr-4 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase hover:bg-secondary/40"
          >
            {showInstalledBody ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Installed</span>
            <span
              data-testid="section-count-installed"
              className="ms-auto min-w-[20px] rounded bg-secondary px-1.5 py-0.5 text-center font-mono text-[10px] text-foreground"
            >
              {sections.installed.length}
            </span>
          </button>

          {showInstalledBody && (
            <div data-testid="section-list-installed">
              {sections.installed.length === 0 ? (
                <p className="px-3 py-2.5 text-[11px] text-muted-foreground">
                  No user-installed extensions yet. Browse Marketplace below or build one in Creator Mode.
                </p>
              ) : (
                sections.installed.map(renderRow)
              )}
            </div>
          )}
        </div>

        {/* 2. BUILT-IN (DEFAULT) section (shipped default plug-ins like Live Preview) — collapsed by default */}
        <div className="border-b border-border/50" data-testid="section-builtin">
          <button
            type="button"
            data-testid="section-toggle-builtin"
            aria-expanded={showBuiltInBody}
            onClick={() => setBuiltInOpen((v) => !v)}
            className="flex w-full items-center gap-1.5 py-1.5 pl-2.5 pr-4 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase hover:bg-secondary/40"
          >
            {showBuiltInBody ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Built-in</span>
            <span className="rounded bg-secondary/70 px-1 py-[1px] text-[9px] font-medium tracking-normal normal-case text-muted-foreground">
              Default
            </span>
            <span
              data-testid="section-count-builtin"
              className="ms-auto min-w-[20px] rounded bg-secondary px-1.5 py-0.5 text-center font-mono text-[10px] text-foreground"
            >
              {sections.builtIn.length}
            </span>
          </button>

          {showBuiltInBody && (
            <div data-testid="section-list-builtin">
              {sections.builtIn.length === 0 ? (
                <p className="px-3 py-2.5 text-[11px] text-muted-foreground">
                  No matching built-in plug-ins.
                </p>
              ) : (
                sections.builtIn.map(renderRow)
              )}
            </div>
          )}
        </div>

        {/* 3. MARKETPLACE section (not installed yet — expanded by default) */}
        <div data-testid="section-marketplace">
          <button
            type="button"
            data-testid="section-toggle-marketplace"
            aria-expanded={showMarketplaceBody}
            onClick={() => setMarketplaceOpen((v) => !v)}
            className="flex w-full items-center gap-1.5 py-1.5 pl-2.5 pr-4 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase hover:bg-secondary/40"
          >
            {showMarketplaceBody ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>Marketplace</span>
            <span
              data-testid="section-count-marketplace"
              className="ms-auto min-w-[20px] rounded bg-secondary px-1.5 py-0.5 text-center font-mono text-[10px] text-foreground"
            >
              {sections.marketplace.length}
            </span>
          </button>

          {showMarketplaceBody && (
            <div data-testid="section-list-marketplace">
              {sections.marketplace.length === 0 ? (
                <div className="flex flex-col items-center px-4 py-6 text-center">
                  <Blocks className="h-7 w-7 text-muted-foreground/60" strokeWidth={1.5} />
                  <p className="mt-2 text-xs font-medium text-foreground">
                    {categoryFilter !== "all" || hasActiveSearch
                      ? "No matching extensions in Marketplace"
                      : registryUrl || combinedExtensions.length > 0
                      ? "All available extensions installed"
                      : "Extensions Marketplace is empty"}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {categoryFilter !== "all" || hasActiveSearch
                      ? "Try clearing your category filter or search query."
                      : registryUrl || combinedExtensions.length > 0
                      ? "Everything available is already installed."
                      : "Connect your buz-extensions index.json URL in config.json to browse official Zero-Trust toolchains."}
                  </p>
                  {!registryUrl && extensions.length === 0 && canConfigureRegistry && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (configPath) void openFile(configPath);
                      }}
                      className="mt-3 h-7 gap-1.5 text-[11px]"
                    >
                      <Settings className="h-3 w-3" />
                      Configure Registry
                    </Button>
                  )}
                </div>
              ) : (
                sections.marketplace.map(renderRow)
              )}
            </div>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
