import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Cpu,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import type { CreatorProposalRecord } from "@/lib/creatorMode";

interface CreatorProposalCardProps {
  record: CreatorProposalRecord;
  onConfirmStep1: () => void;
  onApply: () => void;
  onRollback: () => void;
}

const KIND_LABELS: Record<CreatorProposalRecord["proposal"]["kind"], string> = {
  theme: "Theme (Contract v1.0)",
  "layout-theme": "Full UI Overhaul",
  "ui-plugin": "UI Plug-in",
  "agent-plugin": "Agent + Sub-Agents",
};

export function CreatorProposalCard({
  record,
  onConfirmStep1,
  onApply,
  onRollback,
}: CreatorProposalCardProps) {
  const {
    proposal,
    status,
    stages,
    error,
    source,
    modelLabel,
    repairAttempts,
    preValidated,
  } = record;
  const needsStep1 = proposal.requiresDoubleConfirm && status === "pending";
  const canApply =
    status === "confirm_step1" ||
    (!proposal.requiresDoubleConfirm && status === "pending");

  return (
    <div
      data-testid={`creator-proposal-card-${proposal.id}`}
      className="w-full min-w-0 space-y-2.5 overflow-hidden rounded-lg border border-border bg-background/90 p-3 text-xs shadow-sm"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="font-semibold text-foreground">{proposal.title}</span>
            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground">
              {KIND_LABELS[proposal.kind]}
            </span>
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            {proposal.summary}
          </p>
        </div>

        <span
          data-testid={`creator-risk-badge-${proposal.id}`}
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            proposal.risk === "high"
              ? "border border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-400"
              : proposal.risk === "medium"
              ? "border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400"
              : "border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
          }`}
        >
          {proposal.risk === "high"
            ? "High Risk · 2-Step"
            : proposal.risk === "medium"
            ? "Medium Risk"
            : "Low Risk"}
        </span>
      </div>

      {/* Provenance & Validation Pills */}
      {(source || preValidated || (repairAttempts ?? 0) > 0) && (
        <div
          data-testid={`creator-provenance-${proposal.id}`}
          className="flex flex-wrap items-center gap-1.5"
        >
          {source === "live-llm" && (
            <span className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
              <Cpu className="h-3 w-3 shrink-0" />
              <span>{modelLabel ? `Live LLM · ${modelLabel}` : "Live LLM"}</span>
            </span>
          )}
          {source === "offline-blueprint" && (
            <span className="inline-flex items-center gap-1 rounded border border-border bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
              <Cpu className="h-3 w-3 shrink-0" />
              <span>Offline Blueprint</span>
            </span>
          )}
          {preValidated && status !== "applied" && (
            <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3 w-3 shrink-0" />
              <span>Pre-Validated (Stages 1–3)</span>
            </span>
          )}
          {(repairAttempts ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
              <Wrench className="h-3 w-3 shrink-0" />
              <span>Auto-Repaired ×{repairAttempts}</span>
            </span>
          )}
        </div>
      )}

      {/* Core Protection Guarantee Pill */}
      <div className="flex items-center gap-1.5 rounded-md border border-border/60 bg-secondary/40 px-2 py-1 text-[10.5px] text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span>Core Protection Active — Buz core files remain untouched.</span>
      </div>

      {/* 6-Stage Atomic Hot-Reload Pipeline */}
      <div
        data-testid={`creator-stages-list-${proposal.id}`}
        className="space-y-1 rounded-md border border-border/60 bg-secondary/20 p-2"
      >
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          6-Stage Atomic Hot-Reload Pipeline
        </div>
        {stages.map((st) => (
          <div
            key={st.stage}
            className="flex items-start justify-between gap-2 text-[11px]"
          >
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              {st.status === "passed" ? (
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : st.status === "failed" ? (
                <XCircle className="h-3 w-3 shrink-0 text-destructive" />
              ) : (
                <Circle className="h-3 w-3 shrink-0 text-muted-foreground/60" />
              )}
              <span>
                {st.stage}. {st.name}
              </span>
            </span>
            <span className="max-w-[55%] truncate text-right text-[10px] text-muted-foreground">
              {st.detail}
            </span>
          </div>
        ))}
      </div>

      {error && (
        <div className="flex items-center gap-1.5 rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[11px] text-destructive">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        {needsStep1 && (
          <button
            type="button"
            data-testid={`creator-confirm-step1-${proposal.id}`}
            onClick={onConfirmStep1}
            className="flex items-center gap-1.5 rounded-md border border-amber-500/60 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 transition-colors hover:bg-amber-500/25"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>Step 1/2: Confirm Full UI Overhaul</span>
          </button>
        )}

        {canApply && (
          <button
            type="button"
            data-testid={`creator-apply-btn-${proposal.id}`}
            onClick={onApply}
            className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Sparkles className="h-3 w-3" />
            <span>
              {proposal.requiresDoubleConfirm
                ? "Step 2/2: Apply Atomically"
                : "Apply Atomically (6 Stages)"}
            </span>
          </button>
        )}

        {status === "applied" && (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <span
              data-testid={`creator-applied-badge-${proposal.id}`}
              className="flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Applied Live (6/6 Stages Passed)</span>
            </span>
            <button
              type="button"
              data-testid={`creator-rollback-btn-${proposal.id}`}
              onClick={onRollback}
              className="flex items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-secondary/80"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Rollback</span>
            </button>
          </div>
        )}

        {status === "rolled_back" && (
          <span
            data-testid={`creator-rolled-back-badge-${proposal.id}`}
            className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Rolled back cleanly to prior snapshot</span>
          </span>
        )}
      </div>
    </div>
  );
}
