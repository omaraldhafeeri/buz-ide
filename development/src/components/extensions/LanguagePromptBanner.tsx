import { useEffect } from "react";
import { Download, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LanguageIcon } from "@/components/extensions/LanguageIcon";
import {
  findMissingExtensionForFile,
  formatProgressLabel,
} from "@/lib/extensions";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

export function LanguagePromptBanner({ filePath }: { filePath: string }) {
  const {
    extensions,
    statuses,
    busyIds,
    progressById,
    dismissedRecommendations,
    hasLoadedOnce,
    refreshRegistry,
    install,
    cancelInstall,
    dismissRecommendation,
  } = useExtensionsStore();
  const { openExtensionTab } = useWorkspaceStore();

  useEffect(() => {
    if (!hasLoadedOnce) {
      void refreshRegistry();
    }
  }, [hasLoadedOnce, refreshRegistry]);

  const missingExt = findMissingExtensionForFile(filePath, extensions, statuses);
  if (!missingExt || dismissedRecommendations[missingExt.id]) {
    return null;
  }

  const busy = Boolean(busyIds[missingExt.id]);
  const progress = progressById[missingExt.id];
  const fileExt = filePath.includes(".")
    ? `.${filePath.split(".").pop()?.toLowerCase() ?? ""}`
    : "";

  return (
    <div
      data-testid="language-prompt-banner"
      className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border/60 bg-secondary/35 px-3 py-1.5 text-xs select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <LanguageIcon id={missingExt.id} size="sm" className="h-6 w-6 rounded-md" />
        <div className="min-w-0 truncate">
          <span className="font-semibold text-foreground">{missingExt.name}</span>
          <span className="text-muted-foreground">
            {" "}
            isn&apos;t installed yet — install the official isolated toolchain
            {missingExt.subtitle ? ` (${missingExt.subtitle})` : ""} to run{" "}
            <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10.5px] text-foreground">
              {fileExt || missingExt.name}
            </code>{" "}
            files.
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {busy && progress ? (
          <>
            <span className="font-mono text-[11px] text-foreground">
              {formatProgressLabel(progress)}
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void cancelInstall(missingExt.id)}
              className="h-6 gap-1 px-2 text-[11px] hover:text-destructive"
            >
              <X className="h-3 w-3" />
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              onClick={() => void install(missingExt)}
              className="h-6 gap-1 px-2.5 text-[11px]"
            >
              <Download className="h-3 w-3" />
              Install {missingExt.name}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => openExtensionTab(missingExt.id, missingExt.name, false)}
              className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            >
              Details
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => dismissRecommendation(missingExt.id)}
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
              title="Dismiss suggestion"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
