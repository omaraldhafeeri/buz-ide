// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SearchPanel } from "./SearchPanel";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { searchWorkspaceFiles } from "@/lib/workspace";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@/lib/workspace", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workspace")>("@/lib/workspace");
  return {
    ...actual,
    searchWorkspaceFiles: vi.fn(),
  };
});

installDomPolyfills();

function renderSearch() {
  return render(
    <TooltipProvider>
      <SearchPanel />
    </TooltipProvider>
  );
}

describe("SearchPanel component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({
      rootPath: null,
      focusSearchInputNonce: 0,
      openFileAtLocation: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("disables search input when no folder is open", () => {
    renderSearch();
    const input = screen.getByPlaceholderText(/Open a folder first/i) as HTMLInputElement;
    expect(input.disabled).toBe(true);
  });

  it("searches workspace on Enter, renders matched preview, and opens file at line/column on click", async () => {
    const openAtSpy = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openFileAtLocation: openAtSpy,
    });
    vi.mocked(searchWorkspaceFiles).mockResolvedValue({
      totalMatches: 1,
      truncated: false,
      files: [
        {
          path: "/workspace/demo/src/app.ts",
          relativePath: "src/app.ts",
          matches: [
            {
              line: 42,
              column: 7,
              matchLen: 8,
              preview: "const launchId = 99;",
            },
          ],
        },
      ],
    } as never);

    renderSearch();
    const input = screen.getByPlaceholderText(/Search in files/i);
    fireEvent.change(input, { target: { value: "launchId" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => {
      expect(screen.getByText("app.ts")).toBeTruthy();
      expect(screen.getByText("launchId")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("launchId"));
    expect(openAtSpy).toHaveBeenCalledWith("/workspace/demo/src/app.ts", 42, 7);
  });
});
