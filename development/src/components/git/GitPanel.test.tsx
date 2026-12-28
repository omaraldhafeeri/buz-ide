// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { GitPanel } from "./GitPanel";
import { useGitStore } from "@/store/gitStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("GitPanel component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      rootPath: null,
      openFile: vi.fn().mockResolvedValue(undefined),
      openGitDiffTab: vi.fn().mockResolvedValue(undefined),
      reloadOpenFilesFromDisk: vi.fn().mockResolvedValue(undefined),
    });
    useGitStore.setState({
      status: null,
      branches: [],
      commits: [],
      commitMessage: "",
      loading: false,
      syncing: false,
      generatingMessage: false,
      error: null,
      notice: null,
      setCommitMessage: vi.fn(),
      clearFeedback: vi.fn(),
      refresh: vi.fn().mockResolvedValue(undefined),
      initRepo: vi.fn().mockResolvedValue(undefined),
      stageFile: vi.fn().mockResolvedValue(undefined),
      stageAll: vi.fn().mockResolvedValue(undefined),
      unstageFile: vi.fn().mockResolvedValue(undefined),
      unstageAll: vi.fn().mockResolvedValue(undefined),
      discardFile: vi.fn().mockResolvedValue(undefined),
      commit: vi.fn().mockResolvedValue(undefined),
      checkoutBranch: vi.fn().mockResolvedValue(undefined),
      pull: vi.fn().mockResolvedValue(undefined),
      push: vi.fn().mockResolvedValue(undefined),
      fetch: vi.fn().mockResolvedValue(undefined),
      suggestCommitMessage: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("prompts to open a workspace folder when rootPath is null", () => {
    render(<GitPanel />);
    expect(screen.getByText(/Open a workspace folder to view Git changes/i)).toBeTruthy();
  });

  it("shows Git-not-detected message when gitAvailable is false and allows refresh", () => {
    const refresh = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ rootPath: "/workspace/demo" });
    useGitStore.setState({
      refresh,
      status: {
        gitAvailable: false,
        isRepo: false,
        repoRoot: "",
        branch: "",
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
      } as never,
    });
    render(<GitPanel />);
    expect(screen.getByText(/Git was not detected in your system PATH/i)).toBeTruthy();
    fireEvent.click(screen.getByTitle("Refresh"));
    expect(refresh).toHaveBeenCalled();
  });

  it("renders non-repo state and triggers initRepo on click", () => {
    const initRepo = vi.fn().mockResolvedValue(undefined);
    const refresh = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ rootPath: "/workspace/demo" });
    useGitStore.setState({
      initRepo,
      refresh,
      status: {
        gitAvailable: true,
        isRepo: false,
        repoRoot: "",
        branch: "",
        ahead: 0,
        behind: 0,
        staged: [],
        unstaged: [],
      } as never,
    });
    render(<GitPanel />);
    fireEvent.click(screen.getByRole("button", { name: /Initialize Repository/i }));
    expect(initRepo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTitle("Refresh"));
    expect(refresh).toHaveBeenCalled();
  });

  it("handles staging, unstaging, discard confirmation, diff/file open, sync, composer, feedback, and collapsible sections", async () => {
    const openFile = vi.fn().mockResolvedValue(undefined);
    const openGitDiffTab = vi.fn().mockResolvedValue(undefined);
    const reloadOpenFilesFromDisk = vi.fn().mockResolvedValue(undefined);
    const setCommitMessage = vi.fn();
    const clearFeedback = vi.fn();
    const commit = vi.fn().mockResolvedValue(undefined);
    const stageFile = vi.fn().mockResolvedValue(undefined);
    const stageAll = vi.fn().mockResolvedValue(undefined);
    const unstageFile = vi.fn().mockResolvedValue(undefined);
    const unstageAll = vi.fn().mockResolvedValue(undefined);
    const discardFile = vi.fn().mockResolvedValue(undefined);
    const pull = vi.fn().mockResolvedValue(undefined);
    const push = vi.fn().mockResolvedValue(undefined);
    const fetch = vi.fn().mockResolvedValue(undefined);
    const refresh = vi.fn().mockResolvedValue(undefined);
    const suggestCommitMessage = vi.fn().mockResolvedValue(undefined);

    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openFile,
      openGitDiffTab,
      reloadOpenFilesFromDisk,
    });
    useGitStore.setState({
      status: {
        gitAvailable: true,
        isRepo: true,
        repoRoot: "/workspace/demo",
        branch: "main",
        upstream: "origin/main",
        ahead: 2,
        behind: 1,
        staged: [{ path: "src/main.rs", status: "M", staged: true }],
        unstaged: [
          { path: "README.md", status: "M", staged: false },
          { path: "new.txt", status: "?", staged: false },
          { path: "old.txt", status: "D", staged: false },
        ],
      } as never,
      branches: [
        { name: "main", isCurrent: true },
        { name: "feat/ui", isCurrent: false },
      ] as never,
      commits: [
        {
          hash: "abc123456789",
          shortHash: "abc1234",
          author: "Omar",
          relativeDate: "2m ago",
          subject: "feat: initial",
        },
      ] as never,
      commitMessage: "feat: add UI tests",
      error: "push rejected",
      notice: null,
      setCommitMessage,
      clearFeedback,
      commit,
      stageFile,
      stageAll,
      unstageFile,
      unstageAll,
      discardFile,
      pull,
      push,
      fetch,
      refresh,
      suggestCommitMessage,
    });

    render(<GitPanel />);

    // Header sync actions: Pull, Push, Fetch & Refresh
    fireEvent.click(screen.getByTitle("Pull"));
    await waitFor(() => expect(reloadOpenFilesFromDisk).toHaveBeenCalled());
    fireEvent.click(screen.getByTitle("Push"));
    expect(push).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTitle("Fetch & Refresh"));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    // Commit composer: change text, Ctrl+Enter, AI suggest, Commit button, clear error
    const textarea = screen.getByPlaceholderText(/Message \(Ctrl\+Enter to commit\)/i);
    fireEvent.change(textarea, { target: { value: "fix: tests" } });
    expect(setCommitMessage).toHaveBeenCalledWith("fix: tests");

    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });
    expect(commit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle("Generate Commit Message with AI"));
    expect(suggestCommitMessage).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Commit \(1 staged\)/i }));
    expect(commit).toHaveBeenCalledTimes(2);

    // Clear error banner
    fireEvent.click(screen.getByText("×"));
    expect(clearFeedback).toHaveBeenCalledTimes(1);

    // Row actions: click file to open diff, open full file, stage/unstage, stageAll/unstageAll
    fireEvent.click(screen.getByText("main.rs"));
    expect(openGitDiffTab).toHaveBeenCalledWith("src/main.rs", true);

    const openFileBtns = screen.getAllByTitle("Open File");
    fireEvent.click(openFileBtns[0]);
    expect(openFile).toHaveBeenCalledWith("/workspace/demo/src/main.rs");

    fireEvent.click(screen.getByTitle("Unstage Changes"));
    expect(unstageFile).toHaveBeenCalledWith("src/main.rs", undefined);

    fireEvent.click(screen.getByTitle("Unstage All Changes"));
    expect(unstageAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getAllByTitle("Stage Changes")[0]);
    expect(stageFile).toHaveBeenCalledWith("README.md");

    fireEvent.click(screen.getByTitle("Stage All Changes"));
    expect(stageAll).toHaveBeenCalledTimes(1);

    // Discard confirmation flow: Cancel then Confirm
    fireEvent.click(screen.getAllByTitle("Discard Changes")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(discardFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTitle("Delete Untracked File"));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      expect(discardFile).toHaveBeenCalledWith("new.txt", true);
    });

    // Collapse & expand Staged Changes, Changes, and Recent Commits sections
    fireEvent.click(screen.getByText("Staged Changes"));
    expect(screen.queryByText("main.rs")).toBeNull();
    fireEvent.click(screen.getByText("Changes"));
    expect(screen.queryByText("README.md")).toBeNull();
    fireEvent.click(screen.getByText("Recent Commits"));
    expect(screen.queryByText("feat: initial")).toBeNull();
  });
});
