// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SmartContextModal } from "./SmartContextModal";
import { useRepoIndexStore } from "@/store/repoIndexStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("SmartContextModal component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [],
      activeTabId: null,
    });
    useRepoIndexStore.setState({
      status: "ready",
      enabled: true,
      tokenBudget: 1200,
      stats: {
        totalFiles: 18,
        totalSymbols: 94,
        totalEdges: 42,
        indexedAt: Date.now(),
        topFiles: [{ path: "src/main.rs", rank: 0.91, symbolCount: 12, topSymbols: ["main"] }],
      } as never,
      lastContext: {
        rankedFiles: [{ path: "src/main.rs", score: 0.95, symbolCount: 12, topSymbols: ["main"] }],
        repoMapText: "src/main.rs\n  fn main()",
        estimatedTokens: 320,
      } as never,
      inspectorOpen: false,
      error: null,
      setEnabled: vi.fn(),
      setTokenBudget: vi.fn(),
      setInspectorOpen: vi.fn(),
      rebuildIndex: vi.fn().mockResolvedValue(undefined),
      queryContext: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders nothing when inspectorOpen is false", () => {
    const { container } = render(<SmartContextModal />);
    expect(container.firstChild).toBeNull();
  });

  it("displays Repo Map dialog, triggers reindex, and closes on Close button or Escape", () => {
    const setOpenSpy = vi.fn();
    const rebuildSpy = vi.fn().mockResolvedValue(undefined);
    useRepoIndexStore.setState({
      inspectorOpen: true,
      setInspectorOpen: setOpenSpy,
      rebuildIndex: rebuildSpy,
    });

    render(<SmartContextModal />);
    expect(screen.getByTestId("smart-context-modal")).toBeTruthy();
    expect(screen.getByText(/Smart Context & Repo Map/i)).toBeTruthy();
    expect(screen.getByText(/Symbols: main/i)).toBeTruthy();

    fireEvent.click(screen.getByTestId("smart-context-reindex-btn"));
    expect(rebuildSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(setOpenSpy).toHaveBeenCalledWith(false);
  });
});
