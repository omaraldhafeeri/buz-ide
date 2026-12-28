// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PluginErrorBoundary } from "./PluginErrorBoundary";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function BrokenPluginWidget({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("Simulated plugin crash");
  }
  return <div data-testid="healthy-plugin">Plugin OK</div>;
}

describe("PluginErrorBoundary component", () => {
  it("renders healthy plugin children normally", () => {
    render(
      <PluginErrorBoundary slotName="header-right" extensionId="demo-plugin">
        <BrokenPluginWidget shouldThrow={false} />
      </PluginErrorBoundary>
    );
    expect(screen.getByTestId("healthy-plugin").textContent).toBe("Plugin OK");
    expect(screen.queryByTestId("plugin-error-boundary-fallback")).toBeNull();
  });

  it("isolates a crashing plugin without crashing the IDE shell and invokes onError", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();

    render(
      <PluginErrorBoundary
        slotName="header-right"
        extensionId="bad-plugin"
        onError={onError}
      >
        <BrokenPluginWidget shouldThrow={true} />
      </PluginErrorBoundary>
    );

    const fallback = screen.getByTestId("plugin-error-boundary-fallback");
    expect(fallback.textContent).toContain("Plugin isolated");
    expect(fallback.getAttribute("data-slot")).toBe("header-right");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][1]).toBe("header-right");
    expect(onError.mock.calls[0][2]).toBe("bad-plugin");

    // Retry button is present and clickable
    const retryBtn = screen.getByLabelText("Retry plugin slot");
    expect(retryBtn).toBeTruthy();
    fireEvent.click(retryBtn);

    consoleSpy.mockRestore();
  });
});
