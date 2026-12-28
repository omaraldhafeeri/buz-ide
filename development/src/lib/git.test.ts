// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  fetchGitBranches,
  fetchGitDiff,
  fetchGitLog,
  fetchGitStatus,
  generateAiCommitMessage,
  parseUnifiedDiff,
  runGitCheckout,
  runGitCommit,
  runGitDiscard,
  runGitFetch,
  runGitInit,
  runGitPull,
  runGitPush,
  runGitStage,
  runGitStageAll,
  runGitUnstage,
  runGitUnstageAll,
} from "./git";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

describe("parseUnifiedDiff", () => {
  it("returns empty array for empty or whitespace diff", () => {
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \n\n  ")).toEqual([]);
  });

  it("parses standard unified diff with hunks, additions, deletions, and line numbers", () => {
    const raw = [
      "diff --git a/src/app.ts b/src/app.ts",
      "index 1111111..2222222 100644",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -10,4 +10,5 @@ function greet() {",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
      " return a + b;",
      "",
    ].join("\n");

    const parsed = parseUnifiedDiff(raw);
    expect(parsed).toEqual([
      { kind: "hunk", oldLine: null, newLine: null, text: "@@ -10,4 +10,5 @@ function greet() {" },
      { kind: "context", oldLine: 10, newLine: 10, text: "const a = 1;" },
      { kind: "del", oldLine: 11, newLine: null, text: "const b = 2;" },
      { kind: "add", oldLine: null, newLine: 11, text: "const b = 3;" },
      { kind: "add", oldLine: null, newLine: 12, text: "const c = 4;" },
      { kind: "context", oldLine: 12, newLine: 13, text: "return a + b;" },
    ]);
  });

  it("handles synthesized untracked file diff and no-newline marker", () => {
    const raw = [
      "diff --git a/hello.py b/hello.py",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/hello.py",
      "@@ -0,0 +1,2 @@",
      "+def hi():",
      "+    return 'ok'",
      "\\ No newline at end of file",
    ].join("\n");

    const parsed = parseUnifiedDiff(raw);
    expect(parsed).toHaveLength(4);
    expect(parsed[0].kind).toBe("hunk");
    expect(parsed[1]).toEqual({ kind: "add", oldLine: null, newLine: 1, text: "def hi():" });
    expect(parsed[2]).toEqual({ kind: "add", oldLine: null, newLine: 2, text: "    return 'ok'" });
    expect(parsed[3]).toEqual({
      kind: "meta",
      oldLine: null,
      newLine: null,
      text: "\\ No newline at end of file",
    });
  });

  it("handles multiple hunks and resets line numbers per hunk", () => {
    const raw = [
      "@@ -2,2 +2,2 @@",
      "-old1",
      "+new1",
      "@@ -50,2 +50,2 @@",
      "-old2",
      "+new2",
    ].join("\n");

    const parsed = parseUnifiedDiff(raw);
    expect(parsed[1]).toEqual({ kind: "del", oldLine: 2, newLine: null, text: "old1" });
    expect(parsed[2]).toEqual({ kind: "add", oldLine: null, newLine: 2, text: "new1" });
    expect(parsed[4]).toEqual({ kind: "del", oldLine: 50, newLine: null, text: "old2" });
    expect(parsed[5]).toEqual({ kind: "add", oldLine: null, newLine: 50, text: "new2" });
  });

  it("skips rename/mode headers and classifies truncation notice as meta", () => {
    const raw = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 92%",
      "rename from old.ts",
      "rename to new.ts",
      "old mode 100644",
      "new mode 100755",
      "@@ -1,2 +1,2 @@",
      "-const a = 1;",
      "+const a = 2;",
      "... [Diff truncated for performance — open file to inspect full changes]",
    ].join("\n");

    const parsed = parseUnifiedDiff(raw);
    expect(parsed).toEqual([
      { kind: "hunk", oldLine: null, newLine: null, text: "@@ -1,2 +1,2 @@" },
      { kind: "del", oldLine: 1, newLine: null, text: "const a = 1;" },
      { kind: "add", oldLine: null, newLine: 1, text: "const a = 2;" },
      {
        kind: "meta",
        oldLine: null,
        newLine: null,
        text: "... [Diff truncated for performance — open file to inspect full changes]",
      },
    ]);
  });
});

describe("Git IPC wrappers & browser fallbacks", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("returns safe browser fallbacks outside Tauri runtime", async () => {
    expect(await fetchGitStatus()).toBeNull();
    expect(await runGitInit()).toBe("");
    expect(await fetchGitDiff("a.ts", false)).toBeNull();
    await expect(runGitStage(["a.ts"])).resolves.toBeUndefined();
    await expect(runGitStageAll()).resolves.toBeUndefined();
    await expect(runGitUnstage(["a.ts"])).resolves.toBeUndefined();
    await expect(runGitUnstageAll()).resolves.toBeUndefined();
    await expect(runGitDiscard("a.ts", false)).resolves.toBeUndefined();
    expect(await runGitCommit("msg")).toBe("");
    expect(await fetchGitBranches()).toEqual([]);
    expect(await runGitCheckout("dev", false)).toBe("");
    expect(await runGitPull()).toBe("");
    expect(await runGitPush()).toBe("");
    expect(await runGitFetch()).toBe("");
    expect(await fetchGitLog()).toEqual([]);
    expect(await generateAiCommitMessage()).toBe("");
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("invokes all Git Tauri IPC commands with exact argument payloads", async () => {
    setTauri(true);
    mockedInvoke.mockResolvedValue("ok");

    await fetchGitStatus();
    expect(mockedInvoke).toHaveBeenCalledWith("git_status");

    await runGitInit();
    expect(mockedInvoke).toHaveBeenCalledWith("git_init");

    await fetchGitDiff("src/a.ts", true);
    expect(mockedInvoke).toHaveBeenCalledWith("git_diff", {
      path: "src/a.ts",
      staged: true,
    });

    await runGitStage(["src/a.ts"]);
    expect(mockedInvoke).toHaveBeenCalledWith("git_stage", {
      paths: ["src/a.ts"],
    });

    await runGitStageAll();
    expect(mockedInvoke).toHaveBeenCalledWith("git_stage_all");

    await runGitUnstage(["src/a.ts"]);
    expect(mockedInvoke).toHaveBeenCalledWith("git_unstage", {
      paths: ["src/a.ts"],
    });

    await runGitUnstageAll();
    expect(mockedInvoke).toHaveBeenCalledWith("git_unstage_all");

    await runGitDiscard("src/a.ts", true);
    expect(mockedInvoke).toHaveBeenCalledWith("git_discard", {
      path: "src/a.ts",
      untracked: true,
    });

    await runGitCommit("feat: add tests");
    expect(mockedInvoke).toHaveBeenCalledWith("git_commit", {
      message: "feat: add tests",
    });

    await fetchGitBranches();
    expect(mockedInvoke).toHaveBeenCalledWith("git_branches");

    await runGitCheckout("feat/ui", true);
    expect(mockedInvoke).toHaveBeenCalledWith("git_checkout", {
      branch: "feat/ui",
      create: true,
    });

    await runGitPull();
    expect(mockedInvoke).toHaveBeenCalledWith("git_pull");

    await runGitPush();
    expect(mockedInvoke).toHaveBeenCalledWith("git_push");

    await runGitFetch();
    expect(mockedInvoke).toHaveBeenCalledWith("git_fetch");

    await fetchGitLog(10);
    expect(mockedInvoke).toHaveBeenCalledWith("git_log", {
      limit: 10,
    });

    await generateAiCommitMessage();
    expect(mockedInvoke).toHaveBeenCalledWith("git_generate_commit_message");
  });
});
