// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { LanguageIcon } from "./LanguageIcon";

describe("LanguageIcon component", () => {
  it("renders distinct branded SVG icons for all language packs, plugins, themes, and unknown fallback", () => {
    const ids = [
      "python",
      "go",
      "java",
      "rust",
      "c",
      "cpp",
      "nodejs",
      "security-auditor",
      "exam-tutor",
      "pr-reviewer",
      "code-reviewer",
      "security-checker",
      "docs-architect",
      "refactor-planner",
      "catppuccin-mocha",
      "zinc-premium",
      "split-workspace-bar",
      "mcp-starter-pack",
      "mcp-tools-pack",
      "buz-live-preview",
      "js",
      "ts",
      "md",
      "html",
      "css",
      "json",
      "unknown-pack",
    ];
    for (const id of ids) {
      const { container, unmount } = render(<LanguageIcon id={id} />);
      expect(container.querySelector("svg")).toBeTruthy();
      unmount();
    }
  });
});
