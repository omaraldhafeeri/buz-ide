import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedLlmProvider } from "@/lib/config";

const { testLlmConnectionMock } = vi.hoisted(() => ({
  testLlmConnectionMock: vi.fn(),
}));

vi.mock("@/lib/llm", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm")>("@/lib/llm");
  return {
    ...actual,
    testLlmConnection: testLlmConnectionMock,
  };
});

import { useLlmStore } from "@/store/llmStore";

const openaiProvider: SavedLlmProvider = {
  id: "p-openai",
  preset: "openai",
  name: "OpenAI",
  kind: "cloud",
  base_url: "https://api.openai.com/v1",
};

const ollamaProvider: SavedLlmProvider = {
  id: "p-ollama",
  preset: "ollama",
  name: "Local Ollama",
  kind: "local",
  base_url: "http://127.0.0.1:11434",
};

describe("llmStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLlmStore.setState({
      modelsByProvider: {},
      loadingByProvider: {},
      errorByProvider: {},
      refreshingAll: false,
      lastRefreshedAt: null,
    });
  });

  it("refreshes a provider with live discovered models and caches them", async () => {
    testLlmConnectionMock.mockResolvedValueOnce({
      reachable: true,
      availableModels: ["gpt-4o", "gpt-4o-mini"],
    });

    const models = await useLlmStore.getState().refreshProvider(openaiProvider, "sk-test");
    expect(models.length).toBeGreaterThan(0);
    expect(models).toContain("gpt-4o");
    const state = useLlmStore.getState();
    expect(state.loadingByProvider["p-openai"]).toBe(false);
    expect(state.errorByProvider["p-openai"]).toBeNull();
    expect(state.lastRefreshedAt).not.toBeNull();
  });

  it("falls back to preset sample models when reachable with empty model list, and records unreachable errors", async () => {
    testLlmConnectionMock.mockResolvedValueOnce({
      reachable: true,
      availableModels: [],
    });
    const fallback = await useLlmStore.getState().refreshProvider(openaiProvider);
    expect(fallback.length).toBeGreaterThan(0);

    testLlmConnectionMock.mockResolvedValueOnce({
      reachable: false,
      availableModels: [],
      error: "Connection refused",
    });
    const unreachable = await useLlmStore.getState().refreshProvider(ollamaProvider);
    expect(unreachable).toEqual([]);
    expect(useLlmStore.getState().errorByProvider["p-ollama"]).toBe("Connection refused");

    testLlmConnectionMock.mockResolvedValueOnce({
      reachable: false,
      availableModels: [],
    });
    await useLlmStore.getState().refreshProvider(ollamaProvider);
    expect(useLlmStore.getState().errorByProvider["p-ollama"]).toBe("Provider unreachable");
  });

  it("handles thrown errors cleanly during refreshProvider", async () => {
    testLlmConnectionMock.mockRejectedValueOnce(new Error("timeout"));
    const res = await useLlmStore.getState().refreshProvider(openaiProvider);
    expect(res).toEqual([]);
    expect(useLlmStore.getState().errorByProvider["p-openai"]).toBe("timeout");
    expect(useLlmStore.getState().loadingByProvider["p-openai"]).toBe(false);

    testLlmConnectionMock.mockRejectedValueOnce("socket closed");
    await useLlmStore.getState().refreshProvider(openaiProvider);
    expect(useLlmStore.getState().errorByProvider["p-openai"]).toBe("socket closed");
  });

  it("refreshes all providers, handles empty list, removes cache, and aggregates discovered models", async () => {
    await useLlmStore.getState().refreshAllProviders([]);
    expect(useLlmStore.getState().refreshingAll).toBe(false);

    testLlmConnectionMock
      .mockResolvedValueOnce({ reachable: true, availableModels: ["gpt-4.1"] })
      .mockResolvedValueOnce({ reachable: false, availableModels: [] });

    await useLlmStore.getState().refreshAllProviders([openaiProvider, ollamaProvider]);
    expect(useLlmStore.getState().refreshingAll).toBe(false);

    const all = useLlmStore.getState().getAllDiscoveredModels([openaiProvider, ollamaProvider]);
    expect(all.some((e) => e.providerId === "p-openai" && e.model === "gpt-4.1")).toBe(true);
    // Ollama had 0 live models so it falls back to preset sampleModels
    expect(all.some((e) => e.providerId === "p-ollama")).toBe(true);

    useLlmStore.getState().removeProviderCache("p-openai");
    expect(useLlmStore.getState().modelsByProvider["p-openai"]).toBeUndefined();
    expect(useLlmStore.getState().loadingByProvider["p-openai"]).toBeUndefined();
    expect(useLlmStore.getState().errorByProvider["p-openai"]).toBeUndefined();
  });
});
