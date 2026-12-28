// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ActivityBar } from "./ActivityBar";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { useGitStore } from "@/store/gitStore";
import { useDapStore } from "@/store/dapStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function renderBar() {
  return render(
    <TooltipProvider>
      <ActivityBar />
    </TooltipProvider>
  );
}

describe("ActivityBar component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({ showExplorer: true, activeSidebarView: "explorer" });
    useConfigStore.setState({ settingsOpen: false });
    useGitStore.setState({ status: null });
    useDapStore.setState({ status: "idle" });
  });

  it("renders all 5 sidebar views and settings button with accurate aria-pressed state", () => {
    renderBar();
    expect(screen.getByTestId("activity-explorer").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("activity-search").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("activity-git")).toBeTruthy();
    expect(screen.getByTestId("activity-debug")).toBeTruthy();
    expect(screen.getByTestId("activity-extensions")).toBeTruthy();
    expect(screen.getByTestId("activity-settings")).toBeTruthy();
  });

  it("switches active sidebar view on click and toggles explorer visibility", () => {
    renderBar();
    fireEvent.click(screen.getByTestId("activity-extensions"));
    expect(useWorkspaceStore.getState().activeSidebarView).toBe("extensions");
    expect(useWorkspaceStore.getState().showExplorer).toBe(true);

    // Clicking active view again collapses the sidebar (VS Code behavior)
    fireEvent.click(screen.getByTestId("activity-extensions"));
    expect(useWorkspaceStore.getState().showExplorer).toBe(false);
  });

  it("renders Git change count badge and caps at 99+ for large diffs", () => {
    useGitStore.setState({
      status: {
        isRepo: true,
        branch: "main",
        ahead: 0,
        behind: 0,
        staged: [{ path: "a.ts", status: "M", staged: true }],
        unstaged: [
          { path: "b.ts", status: "M", staged: false },
          { path: "c.ts", status: "?", staged: false },
        ],
      } as never,
    });
    const { rerender } = renderBar();
    expect(screen.getByTestId("activity-git-badge").textContent).toBe("3");

    useGitStore.setState({
      status: {
        isRepo: true,
        branch: "main",
        ahead: 0,
        behind: 0,
        staged: Array.from({ length: 105 }, (_, i) => ({ path: `f${i}.ts`, status: "M", staged: true })),
        unstaged: [],
      } as never,
    });
    rerender(
      <TooltipProvider>
        <ActivityBar />
      </TooltipProvider>
    );
    expect(screen.getByTestId("activity-git-badge").textContent).toBe("99+");
  });

  it("shows live debug indicator dot when DAP session is paused or running", () => {
    useDapStore.setState({ status: "paused" });
    renderBar();
    const dot = screen.getByTestId("activity-debug-dot");
    expect(dot.className).toContain("bg-amber-500");
  });

  it("opens Settings modal when Settings gear is clicked", () => {
    renderBar();
    fireEvent.click(screen.getByTestId("activity-settings"));
    expect(useConfigStore.getState().settingsOpen).toBe(true);
  });
});
