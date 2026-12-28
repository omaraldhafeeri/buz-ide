import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderLock,
  Loader2,
  Settings,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ExtensionSettingsView } from "@/components/extensions/ExtensionSettingsView";
import { LanguageIcon } from "@/components/extensions/LanguageIcon";
import { ThemeIdePreview } from "@/components/extensions/ThemeIdePreview";
import {
  formatBytes,
  formatProgressLabel,
} from "@/lib/extensions";
import {
  getExtensionTypeBadge,
  isBuiltInDefaultPlugin,
  isOptionalMarketplacePlugin,
} from "@/lib/marketplaceSections";
import { useExtensionsStore } from "@/store/extensionsStore";
import { usePluginStore } from "@/store/pluginStore";
import {
  getModifiedSettingKeys,
  resolveExtensionSettingsSchema,
} from "@/lib/extensionSettings";
import { ExtensionDetailSection, useWorkspaceStore } from "@/store/workspaceStore";

export function ExtensionDetailsTab({
  extensionId,
  initialSection = "details",
}: {
  extensionId: string;
  initialSection?: ExtensionDetailSection;
}) {
  const {
    extensions,
    statuses,
    settingsById,
    busyIds,
    progressById,
    install,
    cancelInstall,
    uninstall,
  } = useExtensionsStore();
  const { setExtensionTabSection } = useWorkspaceStore();
  const pluginStore = usePluginStore();
  const [section, setSection] = useState<ExtensionDetailSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection, extensionId]);

  const handleSelectSection = (next: ExtensionDetailSection) => {
    setSection(next);
    setExtensionTabSection(extensionId, next);
  };

  const allPlugins = pluginStore.getAllPlugins();
  const ext = extensions.find((e) => e.id === extensionId) ?? allPlugins.find((p) => p.id === extensionId);
  const modifiedSettingsCount = useMemo(() => {
    if (!ext) return 0;
    const schema = resolveExtensionSettingsSchema(ext);
    return getModifiedSettingKeys(schema, settingsById[ext.id]).length;
  }, [ext, settingsById]);

  if (!ext) {
    return (
      <div className="flex h-full items-center justify-center bg-background text-xs text-muted-foreground">
        Extension "{extensionId}" is not loaded in the current registry.
      </div>
    );
  }

  const isPlugin = Boolean(ext.is_plugin);
  const pluginEnabled = isPlugin ? pluginStore.isPluginEnabled(ext.id) : false;
  const builtInDefault = isBuiltInDefaultPlugin(ext);
  const optionalPlugin = isOptionalMarketplacePlugin(ext);
  const optionalUninstalled = optionalPlugin && !pluginEnabled;
  const status = statuses[ext.id];
  const buzInstalled = Boolean(status?.buz_installed);
  const systemDetected = Boolean(status?.system_detected);
  const busy = Boolean(busyIds[ext.id]);
  const progress = progressById[ext.id];
  const isInstalling = busy && Boolean(progress);
  const platformKeys = Object.keys(ext.platforms);
  const runEntries = Object.entries(ext.run_commands ?? {});
  const envEntries = Object.entries(ext.env ?? {});

  return (
    <ScrollArea className="h-full bg-background">
      <div
        data-testid="extension-details-tab"
        className="buz-ext-details-container mx-auto max-w-4xl py-6 text-foreground"
      >
        {/* Top VS Code-style Header */}
        <div className="flex flex-wrap items-start gap-4 border-b border-border/60 pb-6 sm:flex-nowrap sm:gap-5">
          <LanguageIcon id={ext.id} size="lg" />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                {ext.name}
              </h1>
              <span className="rounded border border-border/70 bg-secondary/75 px-1.5 py-0.5 text-[10.5px] font-medium leading-tight text-muted-foreground">
                {getExtensionTypeBadge(ext)}
              </span>
              {builtInDefault && (
                <Badge variant="secondary" className="text-[11px] font-normal">
                  Built-in Default
                </Badge>
              )}
              {optionalPlugin && pluginEnabled && (
                <Badge variant="secondary" className="gap-1 text-[11px] font-normal">
                  <CheckCircle2 className="h-3 w-3" />
                  Installed
                </Badge>
              )}
              <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                v{ext.version}
              </span>
              {buzInstalled && (
                <Badge variant="secondary" className="gap-1 text-[11px] font-normal">
                  <CheckCircle2 className="h-3 w-3" />
                  Installed in Buz
                </Badge>
              )}
              {systemDetected && !buzInstalled && (
                <Badge variant="secondary" className="gap-1 text-[11px] font-normal">
                  <CheckCircle2 className="h-3 w-3" />
                  Ready on system
                </Badge>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              {ext.subtitle && (
                <>
                  <span className="font-medium text-foreground/80">{ext.subtitle}</span>
                  <span className="text-muted-foreground/50">•</span>
                </>
              )}
              <span>{ext.publisher}</span>
            </div>

            <p className="mt-2.5 text-sm leading-relaxed text-foreground/85">
              {ext.description}
            </p>

            {/* Primary Actions */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {isPlugin ? (
                <>
                  {optionalUninstalled ? (
                    <Button
                      size="sm"
                      variant="default"
                      data-testid={`extension-details-plugin-toggle-${ext.id}`}
                      onClick={() => {
                        if (ext.builtin_plugin || pluginStore.customPlugins[ext.id]) {
                          void pluginStore.setPluginEnabled(ext.id, true);
                        } else {
                          void pluginStore.installCustomPlugin(ext);
                        }
                      }}
                      className="h-7 gap-1.5 px-3.5 text-xs"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Install
                    </Button>
                  ) : optionalPlugin ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      data-testid={`extension-details-plugin-toggle-${ext.id}`}
                      onClick={() => {
                        if (ext.builtin_plugin) {
                          void pluginStore.setPluginEnabled(ext.id, false);
                        } else {
                          void pluginStore.deleteCustomPlugin(ext.id);
                        }
                      }}
                      className="h-7 gap-1.5 px-3 text-xs hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Uninstall
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant={pluginEnabled ? "secondary" : "default"}
                      data-testid={`extension-details-plugin-toggle-${ext.id}`}
                      onClick={() => void pluginStore.setPluginEnabled(ext.id, !pluginEnabled)}
                      className="h-7 gap-1.5 px-3 text-xs"
                    >
                      {pluginEnabled ? "Disable" : "Enable"}
                    </Button>
                  )}
                  {!ext.builtin_plugin && !optionalUninstalled && !optionalPlugin && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void pluginStore.deleteCustomPlugin(ext.id)}
                      className="h-7 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </Button>
                  )}
                </>
              ) : isInstalling && progress ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void cancelInstall(ext.id)}
                  className="h-7 gap-1.5 px-3 text-xs hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel
                </Button>
              ) : buzInstalled ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void uninstall(ext.id)}
                  className="h-7 gap-1.5 px-3 text-xs hover:text-destructive"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Uninstall
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void install(ext)}
                  className="h-7 gap-1.5 px-3.5 text-xs"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {systemDetected ? "Install Portable Copy" : "Install"}
                </Button>
              )}

              {!optionalUninstalled && (
              <Button
                size="sm"
                variant={section === "settings" ? "secondary" : "outline"}
                data-testid="extension-details-settings-btn"
                onClick={() => handleSelectSection("settings")}
                className="h-7 gap-1.5 px-2.5 text-xs"
                title={`Open ${ext.name} settings`}
              >
                <Settings className="h-3.5 w-3.5" />
                Settings
                {modifiedSettingsCount > 0 && (
                  <span className="rounded-full bg-blue-500/20 px-1.5 font-mono text-[10px] text-blue-600 dark:text-blue-400">
                    {modifiedSettingsCount}
                  </span>
                )}
              </Button>
              )}
            </div>

            {isInstalling && progress && (
              <div
                data-testid="extension-details-progress"
                className="mt-3 max-w-md space-y-1.5 rounded-md border border-border/60 bg-secondary/30 p-2.5"
              >
                <div className="flex items-center justify-between gap-3 text-[11px]">
                  <span className="font-medium text-foreground">
                    {formatProgressLabel(progress)}
                  </span>
                  {progress.total_bytes ? (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {formatBytes(progress.downloaded_bytes)} / {formatBytes(progress.total_bytes)}
                    </span>
                  ) : null}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className={`h-full rounded-full bg-foreground transition-all duration-150 ${
                      progress.percent === null ? "w-1/3 animate-pulse" : ""
                    }`}
                    style={
                      progress.percent !== null
                        ? { width: `${Math.max(4, progress.percent)}%` }
                        : undefined
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="mt-4 flex items-center gap-5 overflow-x-auto no-scrollbar border-b border-border/60 text-xs">
          {(
            [
              { id: "details", label: "Details" },
              { id: "features", label: "Features" },
              {
                id: "settings",
                label:
                  modifiedSettingsCount > 0
                    ? `Settings (${modifiedSettingsCount})`
                    : "Settings",
              },
              { id: "security", label: "Security & Trust" },
            ] as Array<{ id: ExtensionDetailSection; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`extension-subtab-${item.id}`}
              onClick={() => handleSelectSection(item.id)}
              className={`shrink-0 whitespace-nowrap border-b-2 pb-2.5 font-medium transition-colors ${
                section === item.id
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Main Content + Right More Info Sidebar */}
        <div className="buz-ext-details-grid mt-6 grid gap-6">
          <div className="min-w-0 space-y-5">
            {section === "details" && (
              <>
                <div className="space-y-2">
                  <h2 className="text-sm font-semibold text-foreground">Overview</h2>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {ext.description}{" "}
                    {isPlugin
                      ? "This Buz IDE plug-in loads declaratively into the sandboxed contribution host and applies its UI or agent contributions instantly without touching Buz IDE core."
                      : "Installing this toolchain places the official binaries in an isolated Buz IDE folder and wires them automatically into the integrated terminal and Run button without requiring administrator privileges."}
                  </p>
                </div>

                {ext.contributes?.themes && ext.contributes.themes.length > 0 && (
                  <div className="space-y-4">
                    {ext.contributes.themes.map((theme) => (
                      <ThemeIdePreview key={theme.id} theme={theme} />
                    ))}
                  </div>
                )}

                {runEntries.length > 0 && (
                  <div className="space-y-2">
                    <h2 className="text-sm font-semibold text-foreground">
                      Quick Run Integration
                    </h2>
                    <div className="space-y-1.5 rounded-lg border border-border/60 bg-secondary/30 p-3">
                      {runEntries.map(([fileExt, cmd]) => (
                        <div
                          key={fileExt}
                          className="flex items-center gap-2 font-mono text-[11px]"
                        >
                          <Terminal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="rounded bg-secondary px-1.5 py-0.5 text-foreground">
                            {fileExt}
                          </span>
                          <span className="truncate text-muted-foreground">{cmd}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {status?.system_detected && status.system_version && (
                  <div className="rounded-lg border border-border/60 bg-secondary/30 p-3 text-xs">
                    <div className="font-medium text-foreground">Detected on this machine</div>
                    <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                      {status.system_version}
                    </div>
                  </div>
                )}
              </>
            )}

            {section === "features" && (
              <div className="space-y-4">
                {(ext.contributes?.toolbarButtons?.length ||
                  ext.contributes?.statusBarItems?.length ||
                  ext.contributes?.commands?.length ||
                  ext.contributes?.agentModes?.length) ? (
                  <div className="space-y-3 rounded-lg border border-border/60 bg-secondary/30 p-4">
                    <h2 className="text-sm font-semibold text-foreground">
                      UI Contribution Points
                    </h2>
                    {ext.contributes?.agentModes && ext.contributes.agentModes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground uppercase">
                          Agent Modes &amp; Sub-Agents
                        </div>
                        {ext.contributes.agentModes.map((am) => (
                          <div
                            key={am.id}
                            className="space-y-1 rounded border border-border/50 bg-background px-2.5 py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-foreground">{am.name}</span>
                              <span className="font-mono text-[10px] text-muted-foreground">
                                engine:{am.baseEngine}
                                {am.subAgents?.length ? ` · ${am.subAgents.length} sub-agents` : ""}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">{am.description}</p>
                            {am.subAgents && am.subAgents.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-1">
                                {am.subAgents.map((sa) => (
                                  <span
                                    key={sa.id}
                                    className="rounded bg-secondary px-1.5 py-0.5 text-[10px] text-foreground"
                                  >
                                    {sa.name} ({sa.permissionScope ?? "read_only"})
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {ext.contributes?.toolbarButtons && ext.contributes.toolbarButtons.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground uppercase">
                          Toolbar Buttons
                        </div>
                        {ext.contributes.toolbarButtons.map((btn) => (
                          <div key={btn.id} className="flex items-center justify-between rounded border border-border/50 bg-background px-2.5 py-1.5 text-xs">
                            <span className="font-medium text-foreground">{btn.title}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {btn.location} · icon:{btn.icon}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {ext.contributes?.statusBarItems && ext.contributes.statusBarItems.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground uppercase">
                          Status Bar Items
                        </div>
                        {ext.contributes.statusBarItems.map((item) => (
                          <div key={item.id} className="flex items-center justify-between rounded border border-border/50 bg-background px-2.5 py-1.5 text-xs">
                            <span className="font-medium text-foreground">{item.text}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              align:{item.alignment}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {ext.contributes?.commands && ext.contributes.commands.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-muted-foreground uppercase">
                          Commands
                        </div>
                        {ext.contributes.commands.map((cmd) => (
                          <div key={cmd.id} className="flex items-center justify-between rounded border border-border/50 bg-background px-2.5 py-1.5 text-xs">
                            <span className="font-medium text-foreground">{cmd.title}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {cmd.action}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
                {ext.detect.binaries.length > 0 && (
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Detected Binaries
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {ext.detect.binaries.map((bin) => (
                        <Badge key={bin} variant="secondary" className="font-mono text-[11px]">
                          {bin}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {envEntries.length > 0 && (
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Environment Variables
                    </h2>
                    <div className="mt-2 space-y-1 rounded-lg border border-border/60 bg-secondary/30 p-3 font-mono text-[11px]">
                      {envEntries.map(([k, v]) => (
                        <div key={k} className="text-muted-foreground">
                          <span className="text-foreground">{k}</span>={v}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {platformKeys.length > 0 && (
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      Supported Platforms ({platformKeys.length})
                    </h2>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {platformKeys.map((p) => (
                        <Badge key={p} variant="outline" className="font-mono text-[11px]">
                          {p}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {section === "settings" && <ExtensionSettingsView ext={ext} />}

            {section === "security" && (
              isPlugin ? (
                <div className="space-y-3" data-testid="plugin-security-view">
                  <div className="rounded-lg border border-border/60 bg-secondary/30 p-4">
                    <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                      <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      Declarative Plug-in Sandbox
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                      Buz IDE plug-ins are schema-validated JSON manifests only. They cannot execute
                      arbitrary scripts, access OS credentials, or modify Buz IDE core files.
                    </p>
                  </div>

                  <div className="rounded-lg border border-border/60 bg-secondary/30 p-4 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                      <FolderLock className="h-4 w-4 text-foreground" />
                      Isolated State &amp; Settings Storage
                    </div>
                    <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                      ~/.buz-ide/plugins.json · ~/.buz-ide/extension-settings.json
                    </p>
                  </div>

                  <div className="rounded-lg border border-border/60 bg-secondary/30 p-4 text-xs space-y-1.5">
                    <div className="font-semibold text-foreground">Origin &amp; Trust Level</div>
                    <p className="text-muted-foreground leading-relaxed">
                      {builtInDefault
                        ? "Official Built-in Default Plug-in shipped with Buz IDE. Can be disabled or re-enabled at any time."
                        : optionalPlugin
                        ? "Official Buz IDE Marketplace Plug-in. Can be installed or uninstalled cleanly with one click."
                        : "Custom User / Creator Mode Plug-in validated against the Buz contribution schema."}
                    </p>
                  </div>
                </div>
              ) : (
              <div className="space-y-3">
                <div className="rounded-lg border border-border/60 bg-secondary/30 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <ShieldCheck className="h-4 w-4 text-foreground" />
                    Zero-Trust Verification
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    Buz IDE never executes install scripts from the registry. Every download is
                    fetched over HTTPS from an allowlisted official upstream host and checked
                    against its official SHA-256 digest before extraction.
                  </p>
                </div>

                <div className="rounded-lg border border-border/60 bg-secondary/30 p-4 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <FolderLock className="h-4 w-4 text-foreground" />
                    Isolated Install Location
                  </div>
                  <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">
                    {status?.bin_dir ?? `~/.buz-ide/toolchains/${ext.id}`}
                  </p>
                </div>

                <div className="space-y-1.5 rounded-lg border border-border/60 bg-secondary/30 p-4 text-xs">
                  <div className="font-semibold text-foreground">Official Upstream Packages</div>
                  {platformKeys.map((pk) => {
                    const art = ext.platforms[pk];
                    return (
                      <div key={pk} className="border-t border-border/40 pt-2 first:border-t-0 first:pt-0">
                        <div className="font-mono text-[11px] text-foreground">{pk}</div>
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          {art.url}
                        </div>
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          SHA-256: {art.sha256 ? art.sha256 : "Verified via official checksum file"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              )
            )}
          </div>

          {/* Compact Right Column: More Info */}
          <aside className="buz-ext-details-aside min-w-0 space-y-4 border-border/60 text-xs">
            <div>
              <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                More Info
              </h3>
              <dl className="mt-2.5 space-y-2 text-[11px]">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Identifier</dt>
                  <dd className="font-mono text-foreground">{ext.id}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Category</dt>
                  <dd className="text-foreground">{getExtensionTypeBadge(ext)}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Version</dt>
                  <dd className="font-mono text-foreground">{ext.version}</dd>
                </div>
                {ext.released_at && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">Released</dt>
                    <dd className="font-mono text-foreground">{ext.released_at}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">License</dt>
                  <dd className="truncate text-right text-foreground" title={ext.license}>
                    {ext.license}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="border-t border-border/60 pt-3">
              <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                Resources
              </h3>
              <a
                href={ext.homepage}
                target="_blank"
                rel="noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
              >
                <ExternalLink className="h-3 w-3" />
                Official Website
              </a>
            </div>
          </aside>
        </div>
      </div>
    </ScrollArea>
  );
}
