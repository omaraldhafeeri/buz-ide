import { useMemo } from "react";
import {
  Bookmark,
  Bug,
  Code2,
  Columns2,
  Compass,
  Eye,
  Flame,
  GitBranch,
  Globe,
  Layers,
  Palette,
  Rocket,
  Shield,
  Sparkles,
  Terminal,
  Wrench,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ExtensionCommandContribution } from "@/lib/extensions";
import {
  collectStatusBarContributions,
  collectToolbarContributions,
  ContributionEvalContext,
  isWebPreviewableFile,
} from "@/lib/contributions";
import { useConfigStore } from "@/store/configStore";
import { usePluginStore } from "@/store/pluginStore";
import { useChatStore } from "@/store/chatStore";
import { useThemeStore } from "@/store/themeStore";
import { PluginErrorBoundary } from "@/components/extensions/PluginErrorBoundary";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function resolveIcon(name?: string) {
  switch ((name ?? "zap").toLowerCase()) {
    case "globe":
      return Globe;
    case "palette":
      return Palette;
    case "sparkles":
      return Sparkles;
    case "terminal":
      return Terminal;
    case "rocket":
      return Rocket;
    case "eye":
      return Eye;
    case "code":
      return Code2;
    case "git-branch":
      return GitBranch;
    case "layers":
      return Layers;
    case "wrench":
      return Wrench;
    case "shield":
      return Shield;
    case "bug":
      return Bug;
    case "flame":
      return Flame;
    case "bookmark":
      return Bookmark;
    case "compass":
      return Compass;
    case "columns":
      return Columns2;
    default:
      return Zap;
  }
}

export async function executeContributedCommand(
  command: ExtensionCommandContribution,
  extensionName: string
): Promise<void> {
  try {
    const ws = useWorkspaceStore.getState();
    const cfg = useConfigStore.getState();
    const themeStore = useThemeStore.getState();
    const pluginStore = usePluginStore.getState();

    switch (command.action) {
      case "buz.livePreview.toggle": {
        if (ws.livePreviewOpen) {
          await ws.closeLivePreview();
        } else {
          const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId) ?? null;
          const activeFile =
            activeTab && activeTab.kind !== "extension" && activeTab.kind !== "git-diff"
              ? activeTab.path || activeTab.name
              : null;
          if (!isWebPreviewableFile(activeFile)) {
            pluginStore.showNotice(
              extensionName,
              "Live Preview is only available for web files (HTML, CSS, JS, TS, SVG)."
            );
            return;
          }
          await ws.openLivePreview();
        }
        return;
      }
      case "buz.terminal.toggle":
        ws.toggleTerminal();
        return;
      case "buz.settings.open":
        cfg.openSettings();
        return;
      case "buz.settings.appearance":
        cfg.openSettings("appearance");
        return;
      case "buz.editor.splitHorizontal":
        ws.splitEditor("horizontal");
        return;
      case "buz.git.open":
        ws.selectSidebarView("git");
        return;
      case "buz.theme.cycle": {
        const all = themeStore.getAllThemes();
        if (all.length === 0) return;
        const idx = all.findIndex((t) => t.id === themeStore.activeThemeId);
        const next = all[(idx + 1) % all.length];
        await themeStore.setActiveTheme(next.id);
        pluginStore.showNotice(extensionName, `Switched theme to ${next.name}`);
        return;
      }
      case "buz.agentMode.select": {
        const targetModeId = command.payload?.trim();
        if (targetModeId) {
          useChatStore.getState().setCustomAgentMode(targetModeId);
          pluginStore.showNotice(extensionName, `Switched agent mode to ${command.title}`);
        }
        return;
      }
      case "buz.notify":
        pluginStore.showNotice(
          extensionName,
          command.payload?.trim() || command.title
        );
        return;
    }
  } catch (err) {
    usePluginStore
      .getState()
      .showNotice(
        extensionName,
        `Command error: ${err instanceof Error ? err.message : String(err)}`
      );
  }
}

function useContributionEvalContext(): ContributionEvalContext {
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const livePreviewOpen = useWorkspaceStore((s) => s.livePreviewOpen);
  const livePreviewPort = useWorkspaceStore((s) => s.livePreviewPort);
  const showTerminal = useWorkspaceStore((s) => s.showTerminal);
  const splitDirection = useWorkspaceStore((s) => s.splitDirection);
  const activeThemeName = useThemeStore((s) => s.activeTheme.name);

  return useMemo(() => {
    const activeTab = openTabs.find((t) => t.id === activeTabId) ?? null;
    const isCodeTab = Boolean(
      activeTab && activeTab.kind !== "extension" && activeTab.kind !== "git-diff"
    );
    const activeFilePath = isCodeTab ? (activeTab?.path || activeTab?.name || null) : null;
    return {
      hasWorkspace: Boolean(rootPath || openTabs.length > 0),
      hasRootPath: Boolean(rootPath),
      hasActiveFile: isCodeTab,
      isWebFile: isWebPreviewableFile(activeFilePath),
      livePreviewOpen,
      livePreviewPort,
      terminalOpen: showTerminal,
      splitActive: splitDirection !== "none",
      activeThemeName,
    };
  }, [
    rootPath,
    openTabs,
    activeTabId,
    livePreviewOpen,
    livePreviewPort,
    showTerminal,
    splitDirection,
    activeThemeName,
  ]);
}

export function PluginToolbarSlot({
  location,
}: {
  location: "header-right" | "editor-title";
}) {
  const disabledIds = usePluginStore((s) => s.disabledIds);
  const enabledOptionalIds = usePluginStore((s) => s.enabledOptionalIds);
  const customPlugins = usePluginStore((s) => s.customPlugins);
  const getAllPlugins = usePluginStore((s) => s.getAllPlugins);
  const getEnabledPluginIds = usePluginStore((s) => s.getEnabledPluginIds);
  const ctx = useContributionEvalContext();

  const items = useMemo(() => {
    const plugins = getAllPlugins();
    const enabled = getEnabledPluginIds();
    return collectToolbarContributions(plugins, enabled, location, ctx);
  }, [disabledIds, enabledOptionalIds, customPlugins, getAllPlugins, getEnabledPluginIds, location, ctx]);

  if (items.length === 0) return null;

  return (
    <PluginErrorBoundary slotName={`toolbar:${location}`}>
      <div
        className="flex shrink-0 items-center gap-1"
        data-testid={`plugin-toolbar-slot-${location}`}
      >
      {items.map((entry) => {
        const Icon = resolveIcon(entry.button.icon);
        return (
          <Tooltip key={`${entry.extensionId}:${entry.button.id}`}>
            <TooltipTrigger asChild>
              <Button
                size="icon"
                variant={entry.active ? "secondary" : "ghost"}
                data-testid={`plugin-btn-${entry.extensionId}-${entry.button.id}`}
                aria-label={entry.tooltip}
                className={`h-7 w-7 shrink-0 ${entry.active ? "text-emerald-500" : ""}`}
                disabled={entry.disabled}
                onClick={() =>
                  void executeContributedCommand(entry.command, entry.extensionName)
                }
              >
                <Icon className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              <span>{entry.tooltip}</span>
              <span className="ml-1.5 text-[10px] opacity-70">
                ({entry.extensionName})
              </span>
            </TooltipContent>
          </Tooltip>
        );
      })}
      </div>
    </PluginErrorBoundary>
  );
}

export function PluginStatusBarSlot({
  alignment,
}: {
  alignment: "left" | "right";
}) {
  const disabledIds = usePluginStore((s) => s.disabledIds);
  const enabledOptionalIds = usePluginStore((s) => s.enabledOptionalIds);
  const customPlugins = usePluginStore((s) => s.customPlugins);
  const getAllPlugins = usePluginStore((s) => s.getAllPlugins);
  const getEnabledPluginIds = usePluginStore((s) => s.getEnabledPluginIds);
  const ctx = useContributionEvalContext();

  const items = useMemo(() => {
    const plugins = getAllPlugins();
    const enabled = getEnabledPluginIds();
    return collectStatusBarContributions(plugins, enabled, alignment, ctx);
  }, [disabledIds, enabledOptionalIds, customPlugins, getAllPlugins, getEnabledPluginIds, alignment, ctx]);

  if (items.length === 0) return null;

  return (
    <PluginErrorBoundary slotName={`statusbar:${alignment}`}>
      <div
        className="flex items-center gap-2"
        data-testid={`plugin-statusbar-slot-${alignment}`}
      >
      {items.map((entry) => {
        const Icon = entry.item.icon ? resolveIcon(entry.item.icon) : null;
        return (
          <button
            key={`${entry.extensionId}:${entry.item.id}`}
            type="button"
            data-testid={`plugin-status-${entry.extensionId}-${entry.item.id}`}
            title={entry.tooltip}
            onClick={() => {
              if (entry.command) {
                void executeContributedCommand(entry.command, entry.extensionName);
              }
            }}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition-colors hover:bg-accent hover:text-foreground ${
              entry.active
                ? "font-medium text-emerald-600 dark:text-emerald-400"
                : "text-muted-foreground"
            }`}
          >
            {Icon && <Icon className="h-3 w-3 shrink-0" />}
            <span>{entry.label}</span>
          </button>
        );
      })}
      </div>
    </PluginErrorBoundary>
  );
}

export const resolveContributionIcon = resolveIcon;
