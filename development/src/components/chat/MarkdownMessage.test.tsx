// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MarkdownMessage } from "./MarkdownMessage";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("MarkdownMessage component", () => {
  it("renders headings, lists, bold, inline code, and fenced code blocks with copy button", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const md = [
      "## Memory Safety",
      "Use **ownership** and `Box<T>`.",
      "",
      "- Borrow checker",
      "- Zero-cost abstractions",
      "",
      "```rust",
      'fn main() { println!("ok"); }',
      "```",
    ].join("\n");

    render(<MarkdownMessage content={md} />);
    expect(screen.getByText("Memory Safety")).toBeTruthy();
    expect(screen.getByText("ownership")).toBeTruthy();
    expect(screen.getByText("Box<T>")).toBeTruthy();
    expect(screen.getByText("Borrow checker")).toBeTruthy();
    expect(screen.getByTestId("chat-code-block").textContent).toContain('println!("ok")');

    const copyBtn = screen.getByRole("button", { name: /Copy/i });
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('fn main() { println!("ok"); }');
  });

  it("detects Arabic content and sets RTL direction automatically", () => {
    const { container } = render(
      <MarkdownMessage content="مرحباً بك في بيئة التطوير الحديثة." />
    );
    expect(container.querySelector('[dir="rtl"]')).toBeTruthy();
  });

  it("never executes or injects raw script tags from untrusted markdown", () => {
    const { container } = render(
      <MarkdownMessage content="Safe text <script>window.__xss=1</script> [click](javascript:alert(1))" />
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });
});
