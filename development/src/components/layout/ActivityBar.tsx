import { Blocks, Bug, Files, GitBranch, Search, Settings } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useConfigStore } from "@/store/configStore";
import { useGitStore } from "@/store/gitStore";
import { useDapStore } from "@/store/dapStore";
import { SidebarView, useWorkspaceStore } from "@/store/workspaceStore";
import { cn } from "@/lib/utils";

const ITEMS: Array<{
  id: SidebarView;
  label: string;
  shortcut: string;
  icon: typeof Files;
}> = [
  { id: "explorer", label: "Explorer", shortcut: "Ctrl+Shift+E", icon: Files },
  { id: "search", label: "Search", shortcut: "Ctrl+Shift+F", icon: Search },
  { id: "git", label: "Source Control", shortcut: "Ctrl+Shift+G", icon: GitBranch },
  { id: "debug", label: "Run and Debug", shortcut: "Ctrl+Shift+D", icon: Bug },
  { id: "extensions", label: "Extensions", shortcut: "Ctrl+Shift+X", icon: Blocks },
];

export function ActivityBar() {
  const { showExplorer, activeSidebarView, selectSidebarView } =
    useWorkspaceStore();
  const { settingsOpen, openSettings } = useConfigStore();
  const gitStatus = useGitStore((s) => s.status);
  const dapStatus = useDapStore((s) => s.status);
  const gitChangeCount =
    (gitStatus?.staged.length ?? 0) + (gitStatus?.unstaged.length ?? 0);
  const tooltipSide =
    typeof document !== "undefined" && document.documentElement.dir === "rtl"
      ? "left"
      : "right";

  return (
    <aside
      aria-label="Activity Bar"
      className="flex w-11 shrink-0 flex-col items-center justify-between border-e border-border/60 bg-background py-1.5 select-none"
    >
      <div className="flex flex-col items-center">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = showExplorer && activeSidebarView === item.id;
          const showGitBadge = item.id === "git" && gitChangeCount > 0;
          const showDebugDot = item.id === "debug" && (dapStatus === "running" || dapStatus === "paused");
          return (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={item.label}
                  aria-pressed={isActive}
                  data-testid={`activity-${item.id}`}
                  onClick={() => selectSidebarView(item.id)}
                  className={cn(
                    "relative flex h-10 w-11 items-center justify-center transition-colors",
                    isActive
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {isActive && (
                    <span className="absolute inset-y-1.5 start-0 w-[2px] rounded-e bg-foreground" />
                  )}
                  <Icon className="h-[19px] w-[19px]" strokeWidth={1.75} />
                  {showGitBadge && (
                    <span
                      data-testid="activity-git-badge"
                      className="absolute end-1.5 bottom-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-semibold leading-none text-black"
                    >
                      {gitChangeCount > 99 ? "99+" : gitChangeCount}
                    </span>
                  )}
                  {showDebugDot && (
                    <span
                      data-testid="activity-debug-dot"
                      className={`absolute end-2 bottom-2 h-2 w-2 rounded-full animate-pulse ${dapStatus === "paused" ? "bg-amber-500" : "bg-emerald-500"}`}
                    />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side={tooltipSide} className="text-xs">
                {item.label}{" "}
                <span className="ms-1 text-muted-foreground">{item.shortcut}</span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>

      {/* Bottom pinned Settings Gear */}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Settings"
            aria-pressed={settingsOpen}
            data-testid="activity-settings"
            onClick={() => openSettings()}
            className={cn(
              "relative flex h-10 w-11 items-center justify-center transition-colors",
              settingsOpen
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {settingsOpen && (
              <span className="absolute inset-y-1.5 start-0 w-[2px] rounded-e bg-foreground" />
            )}
            <Settings className="h-[19px] w-[19px]" strokeWidth={1.75} />
          </button>
        </TooltipTrigger>
        <TooltipContent side={tooltipSide} className="text-xs">
          Settings <span className="ms-1 text-muted-foreground">Ctrl+,</span>
        </TooltipContent>
      </Tooltip>
    </aside>
  );
}
