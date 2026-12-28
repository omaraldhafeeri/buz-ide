// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ModelPickerPopover } from "./ModelPickerPopover";
import { useLlmStore } from "@/store/llmStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

const PROVIDERS = [
  { id: "p-ollama", name: "Local Ollama", preset: "ollama", endpoint: "http://localhost:11434" },
  { id: "p-openai", name: "OpenAI", preset: "openai", endpoint: "https://api.openai.com/v1" },
] as never[];

describe("ModelPickerPopover component", () => {
  beforeEach(() => {
    useLlmStore.setState({
      modelsByProvider: {
        "p-ollama": ["qwen2.5-coder:7b", "deepseek-r1:8b"],
        "p-openai": ["gpt-4.1-mini"],
      } as never,
      refreshingAll: false,
      getAllDiscoveredModels: () => [
        {
          providerId: "p-ollama",
          providerName: "Local Ollama",
          providerPreset: "ollama",
          model: "qwen2.5-coder:7b",
        },
        {
          providerId: "p-ollama",
          providerName: "Local Ollama",
          providerPreset: "ollama",
          model: "deepseek-r1:8b",
        },
        {
          providerId: "p-openai",
          providerName: "OpenAI",
          providerPreset: "openai",
          model: "gpt-4.1-mini",
        },
      ] as never,
    });
  });

  it("applies compact responsive trigger classes and viewport-safe popover width", () => {
    render(
      <ModelPickerPopover
        providers={PROVIDERS}
        activeProviderId="p-ollama"
        activeProviderPreset="ollama"
        activeModel="qwen2.5-coder:7b"
        onSelect={vi.fn()}
        compact
      />
    );

    const trigger = screen.getByTestId("model-picker-trigger");
    expect(trigger.className).toContain("w-full");
    expect(trigger.className).toContain("min-w-0");

    fireEvent.click(trigger);
    const menu = screen.getByTestId("model-picker-trigger-menu");
    expect(menu.className).toContain("max-w-[calc(100vw-2rem)]");
  });

  it("filters discovered models via search and invokes onSelect when clicking an option", () => {
    const onSelect = vi.fn();
    render(
      <ModelPickerPopover
        providers={PROVIDERS}
        activeProviderId="p-ollama"
        activeProviderPreset="ollama"
        activeModel="qwen2.5-coder:7b"
        onSelect={onSelect}
        compact
      />
    );

    fireEvent.click(screen.getByTestId("model-picker-trigger"));
    const search = screen.getByPlaceholderText(/Search models/i);
    fireEvent.change(search, { target: { value: "deepseek" } });

    expect(screen.getByText(/deepseek-r1:8b/i)).toBeTruthy();
    expect(screen.queryByText(/gpt-4\.1-mini/i)).toBeNull();

    fireEvent.click(screen.getByText(/deepseek-r1:8b/i));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].model).toBe("deepseek-r1:8b");
    expect(screen.queryByTestId("model-picker-trigger-menu")).toBeNull();
  });

  it("closes popover on Escape key", () => {
    render(
      <ModelPickerPopover
        providers={PROVIDERS}
        activeProviderId="p-ollama"
        activeProviderPreset="ollama"
        activeModel="qwen2.5-coder:7b"
        onSelect={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId("model-picker-trigger"));
    expect(screen.getByTestId("model-picker-trigger-menu")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("model-picker-trigger-menu")).toBeNull();
  });
});
