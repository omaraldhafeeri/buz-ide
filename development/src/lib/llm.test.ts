// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  LLM_PROVIDER_PRESETS,
  applyAgentEdit,
  cancelChatStream,
  checkLlmHealth,
  deleteLlmApiKey,
  detectTextDirection,
  formatModelDisplayName,
  getLlmKeyStatus,
  isCloudProvider,
  normalizeArabicDisplay,
  normalizeModelWireId,
  onAgentEdit,
  onAgentStep,
  onLlmChunk,
  resetPreviewKeyVault,
  resolveAgentEdit,
  sendChatStream,
  setLlmApiKey,
  sortAndCleanDiscoveredModels,
  testLlmConnection,
} from "./llm";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

describe("LLM utilities, cloud presets, and OS Keychain wrapper", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedListen.mockReset();
    setTauri(false);
    resetPreviewKeyVault();
  });

  afterEach(() => {
    setTauri(false);
  });

  it("detects Arabic RTL vs English LTR text direction", () => {
    expect(detectTextDirection("مرحباً عمر، اشرح لي الدالة")).toBe("rtl");
    expect(detectTextDirection("Explain how pointers work in C")).toBe("ltr");
    expect(detectTextDirection("كيف أكتب for loop في Python؟")).toBe("rtl");
  });

  it("accurately classifies Local vs Cloud providers for the privacy badge", () => {
    expect(isCloudProvider("ollama", "http://localhost:11434")).toBe(false);
    expect(isCloudProvider("ollama", "http://127.0.0.1:11434")).toBe(false);
    expect(isCloudProvider("ollama", "https://remote-ollama.example.com")).toBe(true);
    expect(isCloudProvider("custom", "http://localhost:1234/v1")).toBe(false);
    expect(isCloudProvider("openrouter", "https://openrouter.ai/api/v1")).toBe(true);
    expect(isCloudProvider("groq", "https://api.groq.com/openai/v1")).toBe(true);
    expect(isCloudProvider("gemini")).toBe(true);
  });

  it("exposes curated cloud and local provider presets", () => {
    const ids = LLM_PROVIDER_PRESETS.map((p) => p.id);
    expect(ids).toContain("ollama");
    expect(ids).toContain("openrouter");
    expect(ids).toContain("groq");
    expect(ids).toContain("gemini");
    expect(ids).toContain("openai");
    expect(ids).toContain("deepseek");
  });

  it("manages provider API key status without exposing raw secrets", async () => {
    const initial = await getLlmKeyStatus("openrouter");
    expect(initial.configured).toBe(false);
    expect(initial.source).toBe("none");

    const saved = await setLlmApiKey("openrouter", "sk-or-test-secret");
    expect(saved.configured).toBe(true);
    expect(saved.source).toBe("keychain");

    const health = await testLlmConnection(
      "openrouter",
      "https://openrouter.ai/api/v1",
      "qwen/qwen-2.5-coder-32b-instruct"
    );
    expect(health.reachable).toBe(true);
    expect(health.availableModels.length).toBeGreaterThan(0);

    const cleared = await deleteLlmApiKey("openrouter");
    expect(cleared.configured).toBe(false);
    expect(cleared.source).toBe("none");
  });

  it("strips models/ on wire for Gemini but preserves vendor prefixes for OpenRouter and Groq", () => {
    expect(
      normalizeModelWireId(
        "models/gemini-2.5-flash",
        "gemini",
        "https://generativelanguage.googleapis.com/v1beta/openai"
      )
    ).toBe("gemini-2.5-flash");

    expect(
      normalizeModelWireId(
        "anthropic/claude-3.5-sonnet",
        "openrouter",
        "https://openrouter.ai/api/v1"
      )
    ).toBe("anthropic/claude-3.5-sonnet");

    expect(
      normalizeModelWireId(
        "meta-llama/llama-4-scout-17b-16e-instruct",
        "groq",
        "https://api.groq.com/openai/v1"
      )
    ).toBe("meta-llama/llama-4-scout-17b-16e-instruct");
  });

  it("displays clean short model names and filters non-chat utility models", () => {
    expect(formatModelDisplayName("models/gemini-2.5-flash")).toBe("gemini-2.5-flash");
    expect(formatModelDisplayName("anthropic/claude-3.5-sonnet")).toBe("claude-3.5-sonnet");
    expect(formatModelDisplayName("qwen2.5-coder:7b")).toBe("qwen2.5-coder:7b");

    const cleaned = sortAndCleanDiscoveredModels(
      [
        "models/aqa",
        "models/text-embedding-004",
        "models/imagen-3.0-generate-002",
        "models/antigravity-preview",
        "models/gemini-2.5-flash",
        "models/gemini-2.5-pro",
      ],
      "gemini",
      "https://generativelanguage.googleapis.com/v1beta/openai"
    );
    expect(cleaned).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-pro",
      "antigravity-preview",
    ]);
  });

  it("strips Arabic combining tashkeel marks while preserving hamzas and code", () => {
    expect(normalizeArabicDisplay("أولاً نعطيه اسماً — أهلاً بك، الأخطاء الآن")).toBe(
      "أولا نعطيه اسما — أهلا بك، الأخطاء الآن"
    );
    expect(normalizeArabicDisplay("double itemPrice = 15.5;")).toBe(
      "double itemPrice = 15.5;"
    );
  });

  it("handles browser-preview fallbacks for health, chat stream, edits, and listeners", async () => {
    const health = await checkLlmHealth();
    expect(health.reachable).toBe(false);

    const localOk = await testLlmConnection("ollama", "http://localhost:11434", "qwen2.5-coder:7b");
    expect(localOk.reachable).toBe(true);

    const missingKey = await testLlmConnection("openai", "https://api.openai.com/v1", "gpt-4o");
    expect(missingKey.reachable).toBe(false);
    expect(missingKey.error).toContain("No API key saved");

    await expect(sendChatStream("req-1", [], null)).rejects.toThrow(/Tauri runtime required/i);
    expect(await cancelChatStream("req-1")).toBe(false);

    expect(await applyAgentEdit("src/a.ts", "code")).toEqual({
      fullPath: "src/a.ts",
      relativePath: "src/a.ts",
    });
    expect(await resolveAgentEdit("e1", true, "src/a.ts", "code", "edit")).toEqual({
      fullPath: "src/a.ts",
      relativePath: "src/a.ts",
    });
    expect(await resolveAgentEdit("e2", false, "src/a.ts", "code", "edit")).toBeNull();
    expect(await resolveAgentEdit("e3", true, "src/a.ts", "cmd", "command")).toBeNull();

    const u1 = await onLlmChunk(() => {});
    const u2 = await onAgentStep(() => {});
    const u3 = await onAgentEdit(() => {});
    expect(() => {
      u1();
      u2();
      u3();
    }).not.toThrow();
  });

  it("forwards LLM IPC commands and event subscriptions in Tauri runtime", async () => {
    setTauri(true);
    mockedInvoke
      .mockResolvedValueOnce({ configured: true, source: "keychain", envVar: "OPENAI_API_KEY" })
      .mockResolvedValueOnce({ configured: true, source: "keychain", envVar: "OPENAI_API_KEY" })
      .mockResolvedValueOnce({ configured: false, source: "none", envVar: "OPENAI_API_KEY" })
      .mockResolvedValueOnce({ reachable: true, provider: "ollama", model: "qwen", availableModels: ["qwen"], error: null })
      .mockResolvedValueOnce({ reachable: true, provider: "openai", model: "gpt-4o", availableModels: ["gpt-4o"], error: null })
      .mockResolvedValueOnce(["chunk-1"])
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce({ fullPath: "/p/a.ts", relativePath: "a.ts" })
      .mockResolvedValueOnce({ fullPath: "/p/a.ts", relativePath: "a.ts" });

    const unlistenSpy = vi.fn();
    mockedListen.mockImplementation(async (eventName, cb) => {
      cb({ event: eventName, id: 1, payload: { requestId: "req-1" } as never });
      return unlistenSpy;
    });

    await getLlmKeyStatus("openai");
    expect(mockedInvoke).toHaveBeenCalledWith("llm_get_key_status", { provider: "openai" });

    await setLlmApiKey("openai", " sk-123 ");
    expect(mockedInvoke).toHaveBeenCalledWith("llm_set_api_key", {
      provider: "openai",
      apiKey: "sk-123",
    });

    await deleteLlmApiKey("openai");
    expect(mockedInvoke).toHaveBeenCalledWith("llm_delete_api_key", { provider: "openai" });

    await checkLlmHealth();
    expect(mockedInvoke).toHaveBeenCalledWith("llm_health");

    await testLlmConnection("openai", "https://api.openai.com/v1", "gpt-4o", " sk-123 ");
    expect(mockedInvoke).toHaveBeenCalledWith("llm_test_connection", {
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
      apiKey: "sk-123",
    });

    await sendChatStream("req-1", [{ role: "user", content: "hi" }], null, "creator", "read_only");
    expect(mockedInvoke).toHaveBeenCalledWith("chat_send", {
      requestId: "req-1",
      messages: [{ role: "user", content: "hi" }],
      context: null,
      mode: "creator",
      permission: "read_only",
    });

    expect(await cancelChatStream("req-1")).toBe(true);
    expect(mockedInvoke).toHaveBeenCalledWith("chat_cancel", { requestId: "req-1" });

    await applyAgentEdit("a.ts", "const x = 1;");
    expect(mockedInvoke).toHaveBeenCalledWith("agent_apply_edit", {
      path: "a.ts",
      newContent: "const x = 1;",
    });

    await resolveAgentEdit("e1", true, "a.ts", "const x = 1;", "edit");
    expect(mockedInvoke).toHaveBeenCalledWith("agent_resolve_edit", {
      editId: "e1",
      approved: true,
      path: "a.ts",
      newContent: "const x = 1;",
      actionKind: "edit",
    });

    const chunkCb = vi.fn();
    const stepCb = vi.fn();
    const editCb = vi.fn();
    const u1 = await onLlmChunk(chunkCb);
    const u2 = await onAgentStep(stepCb);
    const u3 = await onAgentEdit(editCb);
    expect(chunkCb).toHaveBeenCalledOnce();
    expect(stepCb).toHaveBeenCalledOnce();
    expect(editCb).toHaveBeenCalledOnce();
    u1();
    u2();
    u3();
    expect(unlistenSpy).toHaveBeenCalledTimes(3);
  });
});
