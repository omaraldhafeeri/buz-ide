// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { ProviderIcon } from "./ProviderIcon";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("ProviderIcon component", () => {
  it("renders valid SVG icons for all major AI provider presets and unknown fallback", () => {
    const presets = ["ollama", "openai", "anthropic", "gemini", "deepseek", "groq", "openrouter", "custom-unknown"];
    for (const preset of presets) {
      const { container, unmount } = render(<ProviderIcon preset={preset} />);
      expect(container.querySelector("svg")).toBeTruthy();
      unmount();
    }
  });
});
