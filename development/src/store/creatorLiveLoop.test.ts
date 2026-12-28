import { beforeEach, describe, expect, it, vi } from "vitest";

const { sendChatStreamMock, isTauriRuntimeMock } = vi.hoisted(() => ({
  sendChatStreamMock: vi.fn(),
  isTauriRuntimeMock: vi.fn(() => true),
}));

vi.mock("@/lib/config", async () => {
  const actual = await vi.importActual<typeof import("@/lib/config")>("@/lib/config");
  return {
    ...actual,
    isTauriRuntime: isTauriRuntimeMock,
  };
});

vi.mock("@/lib/llm", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm")>("@/lib/llm");
  return {
    ...actual,
    sendChatStream: sendChatStreamMock,
    cancelChatStream: vi.fn(async () => {}),
    checkLlmHealth: vi.fn(async () => ({
      reachable: true,
      provider: "ollama",
      model: "qwen2.5-coder:14b",
      availableModels: ["qwen2.5-coder:14b"],
        error: null,
    })),
  };
});

import { useChatStore } from "@/store/chatStore";

describe("Live LLM Creator Mode self-healing loop (chatStore)", () => {
  beforeEach(() => {
    sendChatStreamMock.mockReset();
    sendChatStreamMock.mockResolvedValue([]);
    isTauriRuntimeMock.mockReturnValue(true);
    useChatStore.getState().clearChat();
    useChatStore.setState({
      mode: "creator",
      health: {
        reachable: true,
        provider: "ollama",
        model: "qwen2.5-coder:14b",
        availableModels: ["qwen2.5-coder:14b"],
        error: null,
      },
    });
  });

  it("blocks core file modification requests pre-flight without calling Live LLM", async () => {
    await useChatStore.getState().sendMessage("عدل ملف src-tauri/src/lib.rs واضف زر جديد");
    expect(sendChatStreamMock).not.toHaveBeenCalled();
    const msgs = useChatStore.getState().messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1].content).toContain("Core Boundary Guard");
    expect(msgs[1].isStreaming).toBe(false);
  });

  it("sends native wireMode='creator' and auto-repairs a WCAG contrast failure in 1 pass", async () => {
    await useChatStore.getState().sendMessage("Build a deep navy theme called Ocean Slate");

    expect(sendChatStreamMock).toHaveBeenCalledTimes(1);
    const [requestId, history, , wireMode] = sendChatStreamMock.mock.calls[0];
    expect(wireMode).toBe("creator");
    expect(history[history.length - 1].content).toContain("BUZ CREATOR CONTRACT & LIVE RUNTIME CONTEXT");

    // Pass 1: Live LLM returns a theme with failing WCAG contrast (1.24:1)
    const badThemeChunk = [
      "Here is Ocean Slate.",
      "<buz_creator_proposal>",
      JSON.stringify({
        id: "prop-ocean-slate",
        kind: "theme",
        title: "Ocean Slate",
        summary: "Deep navy theme",
        risk: "low",
        payload: {
          id: "custom-ocean-slate",
          name: "Ocean Slate",
          appearance: "dark",
          colors: {
            background: "220 30% 10%",
            foreground: "220 25% 16%",
            primary: "210 80% 55%",
            primaryForeground: "210 70% 45%",
          },
        },
      }),
      "</buz_creator_proposal>",
    ].join("\n");

    useChatStore.getState().handleChunkEvent({
      requestId,
      delta: badThemeChunk,
      done: true,
      error: null,
      contextFiles: [],
    });

    // Self-healing loop should have triggered a second Live LLM call with repair instructions
    expect(sendChatStreamMock).toHaveBeenCalledTimes(2);
    const [, repairHistory, , repairWireMode] = sendChatStreamMock.mock.calls[1];
    expect(repairWireMode).toBe("creator");
    expect(repairHistory[repairHistory.length - 1].content).toContain(
      "SELF-HEALING VALIDATION REPAIR (Attempt 1/2)"
    );
    expect(useChatStore.getState().isStreaming).toBe(true);

    // Pass 2: Live LLM returns a WCAG-compliant fixed theme
    const fixedThemeChunk = [
      "Fixed contrast for Ocean Slate.",
      "<buz_creator_proposal>",
      JSON.stringify({
        id: "prop-ocean-slate",
        kind: "theme",
        title: "Ocean Slate",
        summary: "High-contrast deep navy theme",
        risk: "low",
        payload: {
          id: "custom-ocean-slate",
          name: "Ocean Slate",
          appearance: "dark",
          colors: {
            background: "222 47% 11%",
            foreground: "210 40% 96%",
            primary: "199 89% 48%",
            primaryForeground: "222 47% 9%",
          },
        },
      }),
      "</buz_creator_proposal>",
    ].join("\n");

    useChatStore.getState().handleChunkEvent({
      requestId,
      delta: fixedThemeChunk,
      done: true,
      error: null,
      contextFiles: [],
    });

    const state = useChatStore.getState();
    expect(state.isStreaming).toBe(false);
    const assistantMsg = state.messages.find((m) => m.id === requestId);
    expect(assistantMsg?.creatorProposals).toHaveLength(1);
    const rec = assistantMsg!.creatorProposals![0];
    expect(rec.source).toBe("live-llm");
    expect(rec.modelLabel).toBe("ollama/qwen2.5-coder:14b");
    expect(rec.repairAttempts).toBe(1);
    expect(rec.preValidated).toBe(true);
    expect(rec.status).toBe("pending");
    expect(rec.stages[0].status).toBe("passed");
    expect(rec.stages[1].status).toBe("passed");
    expect(rec.stages[2].status).toBe("passed");
  });

  it("returns a plain conversational reply with zero proposal cards when Live LLM answers a greeting/question", async () => {
    await useChatStore.getState().sendMessage("من انت ووش تقدر تسوي");
    expect(sendChatStreamMock).toHaveBeenCalledTimes(1);
    const [requestId] = sendChatStreamMock.mock.calls[0];

    useChatStore.getState().handleChunkEvent({
      requestId,
      delta: "أنا وضع المُنشئ (Buz Creator Mode)، أساعدك في بناء الثيمات والإضافات والوكلاء المخصصين داخل Buz IDE.",
      done: true,
      error: null,
      contextFiles: [],
    });

    const state = useChatStore.getState();
    expect(state.isStreaming).toBe(false);
    expect(sendChatStreamMock).toHaveBeenCalledTimes(1);
    const assistantMsg = state.messages.find((m) => m.id === requestId);
    expect(assistantMsg?.content).toContain("Buz Creator Mode");
    expect(assistantMsg?.creatorProposals).toBeUndefined();
  });

  it("handles conversational Creator Mode questions cleanly in offline preview without synthesizing fake themes", async () => {
    isTauriRuntimeMock.mockReturnValue(false);
    await useChatStore.getState().sendMessage("من انت ووش تقدر تسوي");
    await new Promise((r) => setTimeout(r, 90));

    const msgs = useChatStore.getState().messages;
    expect(msgs[msgs.length - 1].content).toContain("Buz Creator Mode");
    expect(msgs[msgs.length - 1].creatorProposals).toBeUndefined();

    await useChatStore.getState().sendMessage("who are you?");
    await new Promise((r) => setTimeout(r, 90));
    const msgsEn = useChatStore.getState().messages;
    expect(msgsEn[msgsEn.length - 1].content).toContain("Buz Creator Mode");
    expect(msgsEn[msgsEn.length - 1].creatorProposals).toBeUndefined();
  });
});
