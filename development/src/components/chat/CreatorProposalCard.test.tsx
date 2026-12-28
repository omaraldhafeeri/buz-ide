// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CreatorProposalCard } from "./CreatorProposalCard";
import type { CreatorProposalRecord } from "@/lib/creatorMode";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function makeRecord(overrides: Partial<CreatorProposalRecord> = {}): CreatorProposalRecord {
  return {
    proposal: {
      id: "prop-1",
      kind: "layout-theme",
      title: "Midnight Neon Overhaul",
      summary: "Updates color tokens and compact chrome.",
      risk: "high",
      requiresDoubleConfirm: true,
    } as never,
    status: "pending",
    stages: [
      { stage: 1, name: "Schema Validation", status: "passed", detail: "Valid contract v1.0" },
      { stage: 2, name: "Core Guard", status: "passed", detail: "0 core files modified" },
    ],
    source: "live-llm",
    modelLabel: "qwen2.5-coder:7b",
    preValidated: true,
    repairAttempts: 1,
    ...overrides,
  } as CreatorProposalRecord;
}

describe("CreatorProposalCard component", () => {
  it("enforces 2-step confirmation gate for high-risk proposals before Apply is shown", () => {
    const onConfirmStep1 = vi.fn();
    const onApply = vi.fn();
    const onRollback = vi.fn();

    const { rerender } = render(
      <CreatorProposalCard
        record={makeRecord({ status: "pending" })}
        onConfirmStep1={onConfirmStep1}
        onApply={onApply}
        onRollback={onRollback}
      />
    );

    expect(screen.getByTestId("creator-risk-badge-prop-1").textContent).toContain("High Risk · 2-Step");
    expect(screen.getByTestId("creator-provenance-prop-1").textContent).toContain("Auto-Repaired ×1");
    expect(screen.queryByTestId("creator-apply-btn-prop-1")).toBeNull();

    fireEvent.click(screen.getByTestId("creator-confirm-step1-prop-1"));
    expect(onConfirmStep1).toHaveBeenCalledTimes(1);

    // After Step 1 completes, Step 2 Apply becomes available
    rerender(
      <CreatorProposalCard
        record={makeRecord({ status: "confirm_step1" })}
        onConfirmStep1={onConfirmStep1}
        onApply={onApply}
        onRollback={onRollback}
      />
    );
    expect(screen.queryByTestId("creator-confirm-step1-prop-1")).toBeNull();
    fireEvent.click(screen.getByTestId("creator-apply-btn-prop-1"));
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("shows live Applied badge and Rollback button after atomic apply, and rolled-back state cleanly", () => {
    const onRollback = vi.fn();
    const { rerender } = render(
      <CreatorProposalCard
        record={makeRecord({ status: "applied" })}
        onConfirmStep1={vi.fn()}
        onApply={vi.fn()}
        onRollback={onRollback}
      />
    );

    expect(screen.getByTestId("creator-applied-badge-prop-1")).toBeTruthy();
    fireEvent.click(screen.getByTestId("creator-rollback-btn-prop-1"));
    expect(onRollback).toHaveBeenCalledTimes(1);

    rerender(
      <CreatorProposalCard
        record={makeRecord({ status: "rolled_back" })}
        onConfirmStep1={vi.fn()}
        onApply={vi.fn()}
        onRollback={onRollback}
      />
    );
    expect(screen.getByTestId("creator-rolled-back-badge-prop-1")).toBeTruthy();
  });
});
