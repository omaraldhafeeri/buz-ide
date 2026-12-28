// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GitDiffTab } from "./GitDiffTab";
import { useGitStore } from "@/store/gitStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { fetchGitDiff } from "@/lib/git";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@/lib/git", async () => {
  const actual = await vi.importActual<typeof import("@/lib/git")>("@/lib/git");
  return {
    ...actual,
    fetchGitDiff: vi.fn(),
  };
});

installDomPolyfills();

describe("GitDiffTab component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openFile: vi.fn().mockResolvedValue(undefined),
      openGitDiffTab: vi.fn(),
      closeTab: vi.fn(),
    });
    useGitStore.setState({
      status: {
        repoRoot: "/workspace/demo",
        staged: [],
        unstaged: [{ path: "src/lib.rs", status: "M" }],
      } as never,
      stageFile: vi.fn().mockResolvedValue(undefined),
      unstageFile: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("loads unified diff, displays additions/deletions, and triggers stageFile on Stage click", async () => {
    const stageSpy = vi.fn().mockResolvedValue(undefined);
    useGitStore.setState({ stageFile: stageSpy });
    vi.mocked(fetchGitDiff).mockResolvedValue({
      path: "src/lib.rs",
      staged: false,
      isBinary: false,
      additions: 1,
      deletions: 1,
      diff: "@@ -1,2 +1,2 @@\n-let x = 1;\n+let x = 2;\n",
    } as never);

    render(<GitDiffTab relPath="src/lib.rs" staged={false} />);

    await waitFor(() => {
      expect(screen.getByText("+1")).toBeTruthy();
      expect(screen.getByText("-1")).toBeTruthy();
    });
    expect(screen.getByText("Working Tree")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Stage$/i }));
    await waitFor(() => {
      expect(stageSpy).toHaveBeenCalledWith("src/lib.rs");
    });
  });

  it("disables Open File button for deleted files", async () => {
    useGitStore.setState({
      status: {
        repoRoot: "/workspace/demo",
        staged: [{ path: "old.ts", status: "D" }],
        unstaged: [],
      } as never,
    });
    vi.mocked(fetchGitDiff).mockResolvedValue({
      path: "old.ts",
      staged: true,
      isBinary: false,
      additions: 0,
      deletions: 3,
      diff: "",
    } as never);

    render(<GitDiffTab relPath="old.ts" staged={true} />);
    await waitFor(() => {
      expect(screen.getByText("Staged")).toBeTruthy();
    });
    const openBtn = screen.getByRole("button", { name: /Open File/i }) as HTMLButtonElement;
    expect(openBtn.disabled).toBe(true);
  });
});
