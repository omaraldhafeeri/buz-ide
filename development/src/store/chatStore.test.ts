// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as llmLib from "@/lib/llm";
import * as configLib from "@/lib/config";
import * as creatorLib from "@/lib/creatorMode";
import { useChatStore } from "@/store/chatStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useGitStore } from "@/store/gitStore";
import { useTodoStore } from "@/store/todoStore";
import { usePluginStore } from "@/store/pluginStore";

describe("chatStore", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useChatStore.getState().clearChat();
    useChatStore.setState({
      mode: "mentor",
      activeCustomModeId: null,
      permission: "read_write",
      health: null,
      checkingHealth: false,
    });
    useTodoStore.getState().resetTodos();
    useWorkspaceStore.setState({
      rootPath: "/proj",
      openTabs: [
        {
          id: "tab-1",
          kind: "file",
          path: "/proj/app.ts",
          name: "app.ts",
          content: "const a = 1;\n",
          dirty: false,
        },
      ],
      activeTabId: "tab-1",
      pendingAgentPrompt: null,
      contextFiles: [],
    });
  });

  it("switches modes, permissions, and custom plugin agent modes safely", () => {
    useChatStore.getState().setMode("coder");
    expect(useChatStore.getState().mode).toBe("coder");

    useChatStore.getState().setPermission("full_access");
    expect(useChatStore.getState().permission).toBe("full_access");

    useChatStore.getState().setCustomAgentMode(null);
    expect(useChatStore.getState().activeCustomModeId).toBeNull();

    useChatStore.getState().setCustomAgentMode("non-existent");
    expect(useChatStore.getState().activeCustomModeId).toBeNull();

    usePluginStore.setState({
      customPlugins: {
        "sec-plugin": {
          id: "sec-plugin",
          name: "Security",
          subtitle: "",
          category: "agent",
          version: "1.0.0",
          description: "",
          publisher: "Buz",
          homepage: "",
          license: "MIT",
          official_source: false,
          detect: { binaries: [], version_args: [] },
          platforms: {},
          contributes: {
            agentModes: [
              {
                id: "sec-audit",
                name: "Security Auditor",
                description: "Read-only audit",
                baseEngine: "mentor",
                defaultPermission: "read_only",
                systemPrompt: "Audit code.",
              },
            ],
          },
        },
      },
      disabledIds: [],
    });

    useChatStore.getState().setCustomAgentMode("sec-audit");
    expect(useChatStore.getState().activeCustomModeId).toBe("sec-audit");
    expect(useChatStore.getState().mode).toBe("mentor");
    expect(useChatStore.getState().permission).toBe("read_only");
  });

  it("refreshes LLM health and handles errors gracefully", async () => {
    vi.spyOn(llmLib, "checkLlmHealth").mockResolvedValueOnce({
      reachable: true,
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      availableModels: ["qwen2.5-coder:7b"],
      error: null,
    });
    await useChatStore.getState().refreshHealth();
    expect(useChatStore.getState().health?.reachable).toBe(true);

    vi.spyOn(llmLib, "checkLlmHealth").mockRejectedValueOnce(new Error("connection refused"));
    await useChatStore.getState().refreshHealth();
    expect(useChatStore.getState().health?.reachable).toBe(false);
    expect(useChatStore.getState().health?.error).toBe("connection refused");
  });

  it("handles streaming chunks, ignores mismatched requests, extracts mentor todo actions, and stops streaming", async () => {
    useChatStore.setState({
      isStreaming: true,
      activeRequestId: "req-1",
      messages: [
        {
          id: "req-1",
          role: "assistant",
          mode: "mentor",
          content: "",
          contextFiles: [],
          createdAt: Date.now(),
          isStreaming: true,
          error: null,
        },
      ],
    });

    useChatStore.getState().handleChunkEvent({
      requestId: "other-req",
      delta: "ignored",
      done: false,
      contextFiles: [],
      error: null,
    });
    expect(useChatStore.getState().messages[0].content).toBe("");

    useChatStore.getState().handleChunkEvent({
      requestId: "req-1",
      delta: "Here is your plan.\n",
      done: false,
      contextFiles: ["app.ts"],
      error: null,
    });
    expect(useChatStore.getState().messages[0].content).toContain("Here is your plan.");
    expect(useWorkspaceStore.getState().contextFiles).toEqual(["app.ts"]);

    useChatStore.getState().handleChunkEvent({
      requestId: "req-1",
      delta: "All set.",
      done: true,
      contextFiles: [],
      error: null,
    });
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().activeRequestId).toBeNull();

    const cancelSpy = vi.spyOn(llmLib, "cancelChatStream").mockResolvedValueOnce(true);
    useChatStore.setState({
      isStreaming: true,
      activeRequestId: "req-2",
      messages: [
        {
          id: "req-2",
          role: "assistant",
          content: "partial",
          contextFiles: [],
          createdAt: Date.now(),
          isStreaming: true,
          error: null,
          proposedEdits: [
            {
              id: "e1",
              requestId: "req-2",
              path: "app.ts",
              isNewFile: false,
              summary: "edit app.ts",
              newContent: "b",
              diff: "+b",
              autoApplied: false,
              actionKind: "edit",
              status: "pending",
              error: null,
            },
          ],
        },
      ],
    });

    await useChatStore.getState().stopStreaming();
    expect(cancelSpy).toHaveBeenCalledWith("req-2");
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().messages[0].proposedEdits?.[0].status).toBe("rejected");
  });

  it("handles agent steps, proposed edits, applyProposedEdit (tab update, new open, command, error), and rejectProposedEdit", async () => {
    const refreshTreeSpy = vi.spyOn(useWorkspaceStore.getState(), "refreshTree").mockResolvedValue(undefined);
    const reloadSpy = vi.spyOn(useWorkspaceStore.getState(), "reloadOpenFilesFromDisk").mockResolvedValue(undefined);
    const openFileSpy = vi.spyOn(useWorkspaceStore.getState(), "openFile").mockResolvedValue(undefined);
    const gitRefreshSpy = vi.spyOn(useGitStore.getState(), "refresh").mockResolvedValue(undefined);

    useChatStore.setState({
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "Working...",
          contextFiles: [],
          createdAt: Date.now(),
          isStreaming: false,
          error: null,
        },
      ],
    });

    useChatStore.getState().handleAgentStepEvent({
      requestId: "m1",
      stepId: "s1",
      tool: "run_command",
      label: "npm test",
      status: "running",
    });
    useChatStore.getState().handleAgentStepEvent({
      requestId: "m1",
      stepId: "s1",
      tool: "run_command",
      label: "npm test",
      status: "done",
    });
    expect(useChatStore.getState().messages[0].toolSteps).toHaveLength(1);
    expect(refreshTreeSpy).toHaveBeenCalled();
    expect(reloadSpy).toHaveBeenCalled();
    expect(gitRefreshSpy).toHaveBeenCalled();

    useChatStore.getState().handleAgentEditEvent({
      id: "e1",
      requestId: "m1",
      path: "app.ts",
      isNewFile: false,
      summary: "edit app.ts",
      newContent: "const a = 2;\n",
      diff: "+const a = 2;",
      autoApplied: false,
      actionKind: "edit",
    });
    useChatStore.getState().handleAgentEditEvent({
      id: "e1",
      requestId: "m1",
      path: "app.ts",
      isNewFile: false,
      summary: "edit app.ts",
      newContent: "const a = 2;\n",
      diff: "+const a = 2;",
      autoApplied: false,
      actionKind: "edit",
    });
    expect(useChatStore.getState().messages[0].proposedEdits).toHaveLength(1);

    useChatStore.getState().handleAgentEditEvent({
      id: "e-auto",
      requestId: "m1",
      path: "other.ts",
      isNewFile: true,
      summary: "create other.ts",
      newContent: "export {};",
      diff: "+export {};",
      autoApplied: true,
      actionKind: "edit",
    });
    expect(useChatStore.getState().messages[0].proposedEdits?.[1].status).toBe("applied");

    vi.spyOn(llmLib, "resolveAgentEdit").mockResolvedValueOnce({ fullPath: "/proj/app.ts" } as never);
    await useChatStore.getState().applyProposedEdit("m1", "e1");
    expect(useChatStore.getState().messages[0].proposedEdits?.[0].status).toBe("applied");
    expect(useWorkspaceStore.getState().openTabs[0].content).toBe("const a = 2;\n");

    useChatStore.getState().handleAgentEditEvent({
      id: "e-cmd",
      requestId: "m1",
      path: "npm test",
      isNewFile: false,
      summary: "run npm test",
      newContent: "npm test",
      diff: "",
      autoApplied: false,
      actionKind: "command",
    });
    vi.spyOn(llmLib, "resolveAgentEdit").mockResolvedValueOnce(null);
    await useChatStore.getState().applyProposedEdit("m1", "e-cmd");
    expect(useChatStore.getState().messages[0].proposedEdits?.find((e) => e.id === "e-cmd")?.status).toBe("applied");

    useChatStore.getState().handleAgentEditEvent({
      id: "e-new",
      requestId: "m1",
      path: "new.ts",
      isNewFile: true,
      summary: "create new.ts",
      newContent: "export const n = 1;",
      diff: "",
      autoApplied: false,
      actionKind: "edit",
    });
    vi.spyOn(llmLib, "resolveAgentEdit").mockResolvedValueOnce({ fullPath: "/proj/new.ts" } as never);
    await useChatStore.getState().applyProposedEdit("m1", "e-new");
    expect(openFileSpy).toHaveBeenCalledWith("/proj/new.ts");

    useChatStore.getState().handleAgentEditEvent({
      id: "e-fail",
      requestId: "m1",
      path: "fail.ts",
      isNewFile: false,
      summary: "edit fail.ts",
      newContent: "x",
      diff: "",
      autoApplied: false,
      actionKind: "edit",
    });
    vi.spyOn(llmLib, "resolveAgentEdit").mockResolvedValueOnce(null);
    await useChatStore.getState().applyProposedEdit("m1", "e-fail");
    const failed = useChatStore.getState().messages[0].proposedEdits?.find((e) => e.id === "e-fail");
    expect(failed?.status).toBe("pending");
    expect(failed?.error).toContain("not applied");

    vi.spyOn(llmLib, "resolveAgentEdit").mockRejectedValueOnce(new Error("ignore"));
    await useChatStore.getState().rejectProposedEdit("m1", "e-fail");
    expect(useChatStore.getState().messages[0].proposedEdits?.find((e) => e.id === "e-fail")?.status).toBe("rejected");
  });

  it("sends messages in both browser preview and Tauri runtime modes with terminal context and error handling", async () => {
    await useChatStore.getState().sendMessage("   ");
    expect(useChatStore.getState().messages).toHaveLength(0);

    // Browser preview mode
    vi.spyOn(configLib, "isTauriRuntime").mockReturnValue(false);
    await useChatStore.getState().sendMessage("Give me a hint");
    expect(useChatStore.getState().messages.length).toBe(2);
    useChatStore.setState({ isStreaming: false, activeRequestId: null });

    // Tauri runtime mode with terminal pending prompt
    vi.spyOn(configLib, "isTauriRuntime").mockReturnValue(true);
    useWorkspaceStore.setState({
      pendingAgentPrompt: {
        filePath: "",
        fileName: "Terminal",
        line: 1,
        col: 1,
        selectedText: "ReferenceError: x is not defined",
        surroundingCode: "",
        language: "shell",
        createdAt: Date.now(),
      },
    });
    const streamSpy = vi.spyOn(llmLib, "sendChatStream").mockResolvedValueOnce(["app.ts"]);
    await useChatStore.getState().sendMessage("Explain this error");
    expect(streamSpy).toHaveBeenCalledTimes(1);
    expect(useWorkspaceStore.getState().pendingAgentPrompt).toBeNull();

    // Tauri runtime error path
    useChatStore.setState({ isStreaming: false, activeRequestId: null });
    vi.spyOn(llmLib, "sendChatStream").mockRejectedValueOnce(new Error("provider down"));
    await useChatStore.getState().sendMessage("Retry");
    expect(useChatStore.getState().isStreaming).toBe(false);
    expect(useChatStore.getState().messages.at(-1)?.error).toBe("provider down");
  });

  it("acknowledges, applies, and rolls back high-risk Creator proposals", async () => {
    const proposal = {
      id: "prop-1",
      title: "Add button",
      summary: "Adds toolbar button",
      kind: "plugin" as const,
      riskLevel: "high" as const,
      requiresDoubleConfirm: true,
      payload: {},
    };
    useChatStore.setState({
      messages: [
        {
          id: "c1",
          role: "assistant",
          mode: "creator",
          content: "Proposal ready",
          contextFiles: [],
          createdAt: Date.now(),
          isStreaming: false,
          error: null,
          creatorProposals: [
            {
              proposal: proposal as never,
              status: "pending",
              stages: [],
              error: null,
            },
          ],
        },
      ],
    });

    const runSpy = vi.spyOn(creatorLib, "runCreatorSixStageHotReload").mockResolvedValueOnce({
      ok: true,
      stages: [],
      snapshot: { kind: "plugin", pluginId: "p1" } as never,
    });
    await useChatStore.getState().applyCreatorProposal("c1", "prop-1");
    expect(runSpy).not.toHaveBeenCalled();

    useChatStore.getState().acknowledgeCreatorHighRisk("c1", "prop-1");
    expect(useChatStore.getState().messages[0].creatorProposals?.[0].status).toBe("confirm_step1");

    await useChatStore.getState().applyCreatorProposal("c1", "prop-1");
    expect(useChatStore.getState().messages[0].creatorProposals?.[0].status).toBe("applied");

    const rollbackSpy = vi.spyOn(creatorLib, "rollbackCreatorHotReload").mockResolvedValueOnce(undefined);
    await useChatStore.getState().rollbackCreatorProposal("c1", "prop-1");
    expect(rollbackSpy).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().messages[0].creatorProposals?.[0].status).toBe("rolled_back");
  });
});
