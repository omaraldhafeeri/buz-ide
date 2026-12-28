import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "./chatStore";
import { useWorkspaceStore } from "./workspaceStore";
import { useGitStore } from "./gitStore";

vi.mock("../lib/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/llm")>();
  return {
    ...actual,
    sendChatStream: vi.fn(async () => []),
    cancelChatStream: vi.fn(async () => true),
    resolveAgentEdit: vi.fn(async (_id, approved, path, _content, actionKind) => {
      if (!approved || actionKind === "command") return null;
      return { fullPath: `/repo/${path}`, relativePath: path };
    }),
    checkLlmHealth: vi.fn(async () => ({
      reachable: true,
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      availableModels: [],
      error: null,
    })),
  };
});

describe("Coder Mode v2 & Workspace Permissions (chatStore)", () => {
  beforeEach(() => {
    useChatStore.setState({
      mode: "coder",
      permission: "read_write",
      messages: [
        {
          id: "req-1",
          role: "assistant",
          mode: "coder",
          content: "",
          contextFiles: [],
          createdAt: Date.now(),
          proposedEdits: [],
          toolSteps: [],
        },
      ],
      isStreaming: false,
      activeRequestId: "req-1",
    });
  });

  it("defaults to read_write and switches cleanly across all 3 workspace permission modes", () => {
    expect(useChatStore.getState().permission).toBe("read_write");
    useChatStore.getState().setPermission("read_only");
    expect(useChatStore.getState().permission).toBe("read_only");
    useChatStore.getState().setPermission("full_access");
    expect(useChatStore.getState().permission).toBe("full_access");
  });

  it("marks autoApplied edits from Full Access as applied and syncs Explorer + open files + Git", () => {
    const refreshTreeSpy = vi.fn(async () => {});
    const reloadSpy = vi.fn(async () => {});
    const gitRefreshSpy = vi.fn(async () => {});
    useWorkspaceStore.setState({
      rootPath: "/repo",
      refreshTree: refreshTreeSpy,
      reloadOpenFilesFromDisk: reloadSpy,
    });
    useGitStore.setState({ refresh: gitRefreshSpy });

    useChatStore.getState().handleAgentEditEvent({
      requestId: "req-1",
      id: "edit-auto-1",
      path: "src/app.ts",
      isNewFile: true,
      summary: "Create app entry",
      diff: "+export const x = 1;",
      newContent: "export const x = 1;",
      autoApplied: true,
      actionKind: "edit",
    });

    const edit = useChatStore.getState().messages[0].proposedEdits?.[0];
    expect(edit?.status).toBe("applied");
    expect(edit?.autoApplied).toBe(true);
    expect(refreshTreeSpy).toHaveBeenCalledTimes(1);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(gitRefreshSpy).toHaveBeenCalledTimes(1);
  });

  it("handles Read & Write command approval cleanly and refreshes workspace when run_command finishes", async () => {
    const refreshTreeSpy = vi.fn(async () => {});
    const reloadSpy = vi.fn(async () => {});
    const gitRefreshSpy = vi.fn(async () => {});
    useWorkspaceStore.setState({
      rootPath: "/repo",
      refreshTree: refreshTreeSpy,
      reloadOpenFilesFromDisk: reloadSpy,
    });
    useGitStore.setState({ refresh: gitRefreshSpy });

    useChatStore.getState().handleAgentEditEvent({
      requestId: "req-1",
      id: "cmd-1",
      path: "$ npm test",
      isNewFile: false,
      summary: "Run test suite",
      diff: "+ $ npm test",
      newContent: "npm test",
      autoApplied: false,
      actionKind: "command",
    });

    expect(useChatStore.getState().messages[0].proposedEdits?.[0]?.status).toBe("pending");
    await useChatStore.getState().applyProposedEdit("req-1", "cmd-1");
    expect(useChatStore.getState().messages[0].proposedEdits?.[0]?.status).toBe("applied");

    useChatStore.getState().handleAgentStepEvent({
      requestId: "req-1",
      stepId: "req-1-step-1",
      tool: "run_command",
      label: "Ran `npm test`",
      status: "done",
    });

    expect(refreshTreeSpy).toHaveBeenCalledTimes(1);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(gitRefreshSpy).toHaveBeenCalledTimes(1);
  });

  it("rejects pending command/edit approvals when stopStreaming is triggered", async () => {
    useChatStore.setState({ isStreaming: true, activeRequestId: "req-1" });
    useChatStore.getState().handleAgentEditEvent({
      requestId: "req-1",
      id: "cmd-cancel-1",
      path: "$ cargo test",
      isNewFile: false,
      summary: "Run cargo test",
      diff: "+ $ cargo test",
      newContent: "cargo test",
      autoApplied: false,
      actionKind: "command",
    });

    expect(useChatStore.getState().messages[0].proposedEdits?.[0]?.status).toBe("pending");
    await useChatStore.getState().stopStreaming();
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().messages[0].proposedEdits?.[0]?.status).toBe("rejected");
  });
});
