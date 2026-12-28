import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GitBranchInfo, GitCommitEntry, GitStatusResult } from "@/lib/git";

const gitMocks = vi.hoisted(() => ({
  fetchGitStatus: vi.fn(),
  fetchGitBranches: vi.fn(),
  fetchGitLog: vi.fn(),
  runGitInit: vi.fn(),
  runGitStage: vi.fn(),
  runGitStageAll: vi.fn(),
  runGitUnstage: vi.fn(),
  runGitUnstageAll: vi.fn(),
  runGitDiscard: vi.fn(),
  runGitCommit: vi.fn(),
  runGitCheckout: vi.fn(),
  runGitPull: vi.fn(),
  runGitPush: vi.fn(),
  runGitFetch: vi.fn(),
  generateAiCommitMessage: vi.fn(),
}));

vi.mock("@/lib/git", () => gitMocks);

import { useGitStore } from "@/store/gitStore";

const repoStatus: GitStatusResult = {
  gitAvailable: true,
  isRepo: true,
  branch: "main",
  ahead: 1,
  behind: 0,
  staged: [{ path: "a.ts", status: "M", staged: true }],
  unstaged: [{ path: "b.ts", status: "M", staged: false }],
};

const sampleBranches: GitBranchInfo[] = [
  { name: "main", isCurrent: true },
  { name: "dev", isCurrent: false },
];

const sampleCommits: GitCommitEntry[] = [
  { hash: "abc1234", shortHash: "abc1234", subject: "init", author: "Omar", relativeDate: "1m ago" },
];

describe("gitStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useGitStore.getState().reset();
    gitMocks.fetchGitStatus.mockResolvedValue(repoStatus);
    gitMocks.fetchGitBranches.mockResolvedValue(sampleBranches);
    gitMocks.fetchGitLog.mockResolvedValue(sampleCommits);
  });

  it("refreshes repo status, handles null status, non-repo status, branch/log fallback, and errors", async () => {
    await useGitStore.getState().refresh();
    expect(useGitStore.getState().status?.branch).toBe("main");
    expect(useGitStore.getState().branches).toEqual(sampleBranches);
    expect(useGitStore.getState().commits).toEqual(sampleCommits);

    // Null status returns cleanly
    gitMocks.fetchGitStatus.mockResolvedValueOnce(null);
    await useGitStore.getState().refresh();
    expect(useGitStore.getState().loading).toBe(false);

    // Non-repo clears branches/commits
    gitMocks.fetchGitStatus.mockResolvedValueOnce({ ...repoStatus, isRepo: false });
    await useGitStore.getState().refresh();
    expect(useGitStore.getState().branches).toEqual([]);
    expect(useGitStore.getState().commits).toEqual([]);

    // Branches/log failure falls back to empty arrays
    gitMocks.fetchGitBranches.mockRejectedValueOnce(new Error("no branches"));
    gitMocks.fetchGitLog.mockRejectedValueOnce(new Error("no commits"));
    await useGitStore.getState().refresh();
    expect(useGitStore.getState().branches).toEqual([]);
    expect(useGitStore.getState().commits).toEqual([]);

    // Status error sets error
    gitMocks.fetchGitStatus.mockRejectedValueOnce(new Error("git missing"));
    await useGitStore.getState().refresh();
    expect(useGitStore.getState().error).toBe("git missing");
  });

  it("handles initRepo, stageFile, stageAll, unstageFile, unstageAll, and discardFile", async () => {
    gitMocks.runGitInit.mockResolvedValueOnce(undefined);
    await useGitStore.getState().initRepo();
    expect(useGitStore.getState().notice).toContain("Initialized");

    gitMocks.runGitStage.mockResolvedValueOnce(undefined);
    await useGitStore.getState().stageFile("b.ts");
    expect(gitMocks.runGitStage).toHaveBeenCalledWith(["b.ts"]);

    gitMocks.runGitStageAll.mockResolvedValueOnce(undefined);
    await useGitStore.getState().stageAll();
    expect(gitMocks.runGitStageAll).toHaveBeenCalledTimes(1);

    gitMocks.runGitUnstage.mockResolvedValueOnce(undefined);
    await useGitStore.getState().unstageFile("new.ts", "old.ts");
    expect(gitMocks.runGitUnstage).toHaveBeenCalledWith(["new.ts", "old.ts"]);

    gitMocks.runGitUnstage.mockResolvedValueOnce(undefined);
    await useGitStore.getState().unstageFile("a.ts");
    expect(gitMocks.runGitUnstage).toHaveBeenCalledWith(["a.ts"]);

    gitMocks.runGitUnstageAll.mockResolvedValueOnce(undefined);
    await useGitStore.getState().unstageAll();
    expect(gitMocks.runGitUnstageAll).toHaveBeenCalledTimes(1);

    gitMocks.runGitDiscard.mockResolvedValueOnce(undefined);
    await useGitStore.getState().discardFile("c.ts", true);
    expect(gitMocks.runGitDiscard).toHaveBeenCalledWith("c.ts", true);
  });

  it("commits with validation, auto-stages when staged is empty, and handles checkout/pull/push/fetch/suggest", async () => {
    // Empty commit message rejected
    await useGitStore.getState().commit();
    expect(useGitStore.getState().error).toContain("commit message");
    expect(gitMocks.runGitCommit).not.toHaveBeenCalled();

    // Auto-stage when staged is empty and unstaged is non-empty
    useGitStore.setState({
      status: { ...repoStatus, staged: [], unstaged: repoStatus.unstaged },
      commitMessage: "feat: auto stage",
    });
    gitMocks.runGitStageAll.mockResolvedValueOnce(undefined);
    gitMocks.runGitCommit.mockResolvedValueOnce(undefined);
    await useGitStore.getState().commit();
    expect(gitMocks.runGitStageAll).toHaveBeenCalledTimes(1);
    expect(gitMocks.runGitCommit).toHaveBeenCalledWith("feat: auto stage");
    expect(useGitStore.getState().commitMessage).toBe("");
    expect(useGitStore.getState().notice).toContain("Committed");

    // Checkout existing & create branch
    gitMocks.runGitCheckout.mockResolvedValueOnce(undefined);
    await useGitStore.getState().checkoutBranch("dev");
    expect(useGitStore.getState().notice).toContain("Switched to 'dev'");

    gitMocks.runGitCheckout.mockResolvedValueOnce(undefined);
    await useGitStore.getState().checkoutBranch("feat/ui", true);
    expect(useGitStore.getState().notice).toContain("Created and switched to 'feat/ui'");

    // Pull, push, fetch
    gitMocks.runGitPull.mockResolvedValueOnce("Already up to date.");
    await useGitStore.getState().pull();
    expect(useGitStore.getState().notice).toBe("Already up to date.");

    gitMocks.runGitPull.mockResolvedValueOnce("   ");
    await useGitStore.getState().pull();
    expect(useGitStore.getState().notice).toBe("Pull complete.");

    gitMocks.runGitPush.mockResolvedValueOnce("");
    await useGitStore.getState().push();
    expect(useGitStore.getState().notice).toBe("Push complete.");

    gitMocks.runGitFetch.mockResolvedValueOnce(undefined);
    await useGitStore.getState().fetch();
    expect(useGitStore.getState().notice).toContain("Fetched");

    // Suggest commit message (value and empty)
    gitMocks.generateAiCommitMessage.mockResolvedValueOnce("chore: update tests");
    await useGitStore.getState().suggestCommitMessage();
    expect(useGitStore.getState().commitMessage).toBe("chore: update tests");

    gitMocks.generateAiCommitMessage.mockResolvedValueOnce("");
    await useGitStore.getState().suggestCommitMessage();
    expect(useGitStore.getState().generatingMessage).toBe(false);

    useGitStore.getState().setCommitMessage("manual");
    expect(useGitStore.getState().commitMessage).toBe("manual");
    useGitStore.getState().clearFeedback();
    expect(useGitStore.getState().error).toBeNull();
    expect(useGitStore.getState().notice).toBeNull();
  });

  it("captures errors across all mutating git actions cleanly", async () => {
    const actions: Array<[() => void, () => Promise<void>]> = [
      [() => gitMocks.runGitInit.mockRejectedValueOnce(new Error("init err")), () => useGitStore.getState().initRepo()],
      [() => gitMocks.runGitStage.mockRejectedValueOnce(new Error("stage err")), () => useGitStore.getState().stageFile("a.ts")],
      [() => gitMocks.runGitStageAll.mockRejectedValueOnce(new Error("stageAll err")), () => useGitStore.getState().stageAll()],
      [() => gitMocks.runGitUnstage.mockRejectedValueOnce(new Error("unstage err")), () => useGitStore.getState().unstageFile("a.ts")],
      [() => gitMocks.runGitUnstageAll.mockRejectedValueOnce(new Error("unstageAll err")), () => useGitStore.getState().unstageAll()],
      [() => gitMocks.runGitDiscard.mockRejectedValueOnce(new Error("discard err")), () => useGitStore.getState().discardFile("a.ts", false)],
      [
        () => {
          useGitStore.setState({ commitMessage: "msg", status: repoStatus });
          gitMocks.runGitCommit.mockRejectedValueOnce(new Error("commit err"));
        },
        () => useGitStore.getState().commit(),
      ],
      [() => gitMocks.runGitCheckout.mockRejectedValueOnce(new Error("checkout err")), () => useGitStore.getState().checkoutBranch("x")],
      [() => gitMocks.runGitPull.mockRejectedValueOnce(new Error("pull err")), () => useGitStore.getState().pull()],
      [() => gitMocks.runGitPush.mockRejectedValueOnce(new Error("push err")), () => useGitStore.getState().push()],
      [() => gitMocks.runGitFetch.mockRejectedValueOnce(new Error("fetch err")), () => useGitStore.getState().fetch()],
      [() => gitMocks.generateAiCommitMessage.mockRejectedValueOnce(new Error("ai err")), () => useGitStore.getState().suggestCommitMessage()],
    ];

    for (const [setup, run] of actions) {
      setup();
      await run();
      expect(useGitStore.getState().error).toContain("err");
    }
  });
});
