import { ArrowDownToLine, CheckCircle2, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatUpdateBytes } from "@/lib/updater";
import { useUpdaterStore } from "@/store/updaterStore";

export function UpdateBanner() {
  const { status, updateInfo, progress, error, dismissed, installUpdate, dismiss } =
    useUpdaterStore();

  if (dismissed) return null;
  if (
    status !== "available" &&
    status !== "downloading" &&
    status !== "ready" &&
    status !== "up_to_date" &&
    status !== "error"
  ) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="app-update-banner"
      className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-secondary/40 px-3 py-1.5 text-xs text-foreground"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {status === "downloading" ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground" />
        ) : status === "ready" || status === "up_to_date" ? (
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        ) : (
          <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-foreground" />
        )}

        {status === "available" && updateInfo?.version && (
          <p className="truncate text-muted-foreground">
            <span className="font-medium text-foreground">
              Buz IDE v{updateInfo.version} is available
            </span>
            {updateInfo.notes ? ` — ${updateInfo.notes}` : " — ready for silent background update."}
          </p>
        )}

        {status === "downloading" && (
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="shrink-0 font-medium text-foreground">
              Downloading v{updateInfo?.version ?? ""}…
            </span>
            <div className="h-1.5 w-36 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-foreground transition-all duration-150"
                style={{ width: `${progress?.percent ?? 15}%` }}
              />
            </div>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {progress?.percent != null ? `${progress.percent}%` : ""}
              {progress?.total
                ? ` · ${formatUpdateBytes(progress.downloaded)} / ${formatUpdateBytes(progress.total)}`
                : ""}
            </span>
          </div>
        )}

        {status === "ready" && (
          <p className="truncate text-muted-foreground">
            <span className="font-medium text-foreground">
              Update v{updateInfo?.version ?? ""} installed
            </span>
            {" — restarting Buz IDE…"}
          </p>
        )}

        {status === "up_to_date" && (
          <p className="truncate text-muted-foreground">
            <span className="font-medium text-foreground">Buz IDE is up to date</span>
            {updateInfo?.current_version ? ` (v${updateInfo.current_version}).` : "."}
          </p>
        )}

        {status === "error" && (
          <p className="truncate text-destructive">{error || "Update check failed."}</p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {status === "available" && (
          <Button
            size="sm"
            variant="default"
            className="h-6 gap-1.5 px-2.5 text-[11px]"
            onClick={() => void installUpdate()}
          >
            <RefreshCw className="h-3 w-3" />
            <span>Update &amp; Restart</span>
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="h-6 w-6 text-muted-foreground hover:text-foreground"
          title="Dismiss"
          onClick={dismiss}
        >
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
