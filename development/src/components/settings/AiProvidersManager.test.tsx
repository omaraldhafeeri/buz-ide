// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AiProvidersManager } from "./AiProvidersManager";
import { useLlmStore } from "@/store/llmStore";
import type { LlmConfig } from "@/lib/config";
import * as llmLib from "@/lib/llm";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const BASE_LLM: LlmConfig = {
  provider: "ollama",
  active_provider_id: "p-ollama",
  model: "qwen2.5-coder:7b",
  base_url: "http://localhost:11434",
  temperature: 0.2,
  providers: [
    {
      id: "p-ollama",
      preset: "ollama",
      name: "Local Ollama",
      kind: "local",
      base_url: "http://localhost:11434",
      has_key: false,
    },
    {
      id: "p-openai",
      preset: "openai",
      name: "OpenAI Cloud",
      kind: "cloud",
      base_url: "https://api.openai.com/v1",
      has_key: true,
    },
  ],
} as never;

describe("AiProvidersManager component", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useLlmStore.setState({
      modelsByProvider: {
        "p-ollama": ["qwen2.5-coder:7b"],
        "p-openai": ["gpt-4.1-mini"],
      } as never,
      loadingByProvider: {},
      errorByProvider: {},
      refreshingAll: false,
      refreshProvider: vi.fn().mockResolvedValue(["gpt-4.1-mini"]),
      refreshAllProviders: vi.fn().mockResolvedValue(undefined),
      removeProviderCache: vi.fn(),
    });
  });

  it("renders empty state when no providers exist and opens Add Provider dialog", () => {
    const emptyLlm = { ...BASE_LLM, providers: [] } as LlmConfig;
    render(<AiProvidersManager llm={emptyLlm} onChangeLlm={vi.fn()} />);
    expect(screen.getByTestId("providers-empty-state")).toBeTruthy();

    fireEvent.click(screen.getByTestId("add-provider-empty-btn"));
    expect(screen.getByTestId("provider-editor-dialog")).toBeTruthy();

    // Close via Cancel button
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByTestId("provider-editor-dialog")).toBeNull();
  });

  it("never exposes saved API keys in plaintext when opening Edit dialog via button or double-click", () => {
    render(<AiProvidersManager llm={BASE_LLM} onChangeLlm={vi.fn()} />);

    // Open via Edit button
    fireEvent.click(screen.getByRole("button", { name: "Edit OpenAI Cloud" }));
    const keyInput = screen.getByTestId("provider-api-key-input") as HTMLInputElement;
    expect(keyInput.value).toBe("");

    // Close via X button
    fireEvent.click(screen.getByRole("button", { name: "Close provider dialog" }));
    expect(screen.queryByTestId("provider-editor-dialog")).toBeNull();

    // Open via row double-click
    fireEvent.doubleClick(screen.getByTestId("provider-row-p-openai"));
    expect(screen.getByTestId("provider-editor-dialog")).toBeTruthy();
  });

  it("validates required fields, auto-detects cloud preset from API key, and saves provider", async () => {
    const setKeySpy = vi.spyOn(llmLib, "setLlmApiKey").mockResolvedValue({ provider_id: "p", has_key: true, masked: "gsk_...1234", source: "keyring" } as never);
    let currentLlm: LlmConfig = { ...BASE_LLM, model: "" };
    const onChangeLlm = vi.fn((updater: (prev: LlmConfig) => LlmConfig) => {
      currentLlm = updater(currentLlm);
    });
    const refreshProvider = vi.fn().mockResolvedValue(["gpt-4.1"]);
    useLlmStore.setState({ refreshProvider });

    render(<AiProvidersManager llm={currentLlm} onChangeLlm={onChangeLlm} />);
    fireEvent.click(screen.getByTestId("add-provider-bottom-btn"));

    // Select OpenAI preset and attempt save without API key -> shows validation error
    fireEvent.click(screen.getByRole("button", { name: /^OpenAI$/i }));
    fireEvent.click(screen.getByTestId("provider-save-btn"));
    expect(screen.getByText(/An API key is required for OpenAI/i)).toBeTruthy();

    // Clear name -> shows name required error
    const nameInput = screen.getByPlaceholderText(/Ollama Local, OpenAI/i);
    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.click(screen.getByTestId("provider-save-btn"));
    expect(screen.getByText(/Provider name is required/i)).toBeTruthy();

    // Restore name, clear URL -> shows URL required error
    fireEvent.change(nameInput, { target: { value: "My Provider" } });
    const urlInput = screen.getByPlaceholderText("http://localhost:11434");
    fireEvent.change(urlInput, { target: { value: "   " } });
    fireEvent.click(screen.getByTestId("provider-save-btn"));
    expect(screen.getByText(/API Base URL is required/i)).toBeTruthy();

    // Paste a Groq API key -> auto-detects Groq preset and updates URL/name
    fireEvent.change(screen.getByTestId("provider-api-key-input"), {
      target: { value: "gsk_test_example_placeholder" },
    });
    expect(screen.getByText(/Auto-detected: Groq/i)).toBeTruthy();

    // Save provider -> stores encrypted key, updates llm config, refreshes models
    fireEvent.click(screen.getByTestId("provider-save-btn"));
    await waitFor(() => {
      expect(setKeySpy).toHaveBeenCalledWith("groq", "gsk_test_example_placeholder");
      expect(onChangeLlm).toHaveBeenCalled();
      expect(refreshProvider).toHaveBeenCalledTimes(1);
    });
    expect(currentLlm.providers?.some((p) => p.preset === "groq")).toBe(true);
    expect(currentLlm.model).toBe("gpt-4.1");
  });

  it("supports single delete, select-all bulk delete, refresh all, and temperature slider", async () => {
    const deleteKeySpy = vi.spyOn(llmLib, "deleteLlmApiKey").mockResolvedValue({ provider_id: "p", has_key: false, masked: null, source: "none" } as never);
    const removeProviderCache = vi.fn();
    const refreshAllProviders = vi.fn().mockResolvedValue(undefined);
    useLlmStore.setState({ removeProviderCache, refreshAllProviders });

    let currentLlm: LlmConfig = { ...BASE_LLM };
    const onChangeLlm = vi.fn((updater: (prev: LlmConfig) => LlmConfig) => {
      currentLlm = updater(currentLlm);
    });

    render(<AiProvidersManager llm={currentLlm} onChangeLlm={onChangeLlm} />);

    // Refresh all models button
    fireEvent.click(screen.getByRole("button", { name: /Refresh Models/i }));
    expect(refreshAllProviders).toHaveBeenCalledWith(BASE_LLM.providers);

    // Adjust temperature slider
    const slider = screen.getByLabelText("Temperature");
    fireEvent.change(slider, { target: { value: "0.7" } });
    expect(currentLlm.temperature).toBe(0.7);

    // Select single row, then toggle select-all, then bulk delete
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Local Ollama" }));
    expect(screen.getByText("1 selected")).toBeTruthy();

    fireEvent.click(screen.getByTestId("providers-select-all"));
    expect(screen.getByText("2 selected")).toBeTruthy();

    fireEvent.click(screen.getByTestId("providers-bulk-delete"));
    await waitFor(() => {
      expect(removeProviderCache).toHaveBeenCalledWith("p-ollama");
      expect(removeProviderCache).toHaveBeenCalledWith("p-openai");
      expect(deleteKeySpy).toHaveBeenCalledWith("openai");
    });
    expect(currentLlm.providers).toHaveLength(0);
  });

  it("deletes a single provider via its row trash button", async () => {
    const deleteKeySpy = vi.spyOn(llmLib, "deleteLlmApiKey").mockResolvedValue({ provider_id: "p", has_key: false, masked: null, source: "none" } as never);
    let currentLlm: LlmConfig = { ...BASE_LLM };
    const onChangeLlm = vi.fn((updater: (prev: LlmConfig) => LlmConfig) => {
      currentLlm = updater(currentLlm);
    });

    render(<AiProvidersManager llm={currentLlm} onChangeLlm={onChangeLlm} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete OpenAI Cloud" }));
    await waitFor(() => {
      expect(deleteKeySpy).toHaveBeenCalledWith("openai");
    });
    expect(currentLlm.providers).toHaveLength(1);
    expect(currentLlm.providers?.[0].id).toBe("p-ollama");
  });
});
