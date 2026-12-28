// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { UpdateBanner } from "./UpdateBanner";
import { useUpdaterStore } from "@/store/updaterStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("UpdateBanner component", () => {
  beforeEach(() => {
    useUpdaterStore.setState({
      status: "idle",
      updateInfo: null,
      progress: null,
      error: null,
      dismissed: false,
      installUpdate: vi.fn().mockResolvedValue(undefined),
      dismiss: vi.fn(),
    });
  });

  it("renders nothing when idle or dismissed", () => {
    const { container, rerender } = render(<UpdateBanner />);
    expect(container.firstChild).toBeNull();

    useUpdaterStore.setState({ status: "available", updateInfo: { version: "0.2.0" } as never, dismissed: true });
    rerender(<UpdateBanner />);
    expect(container.firstChild).toBeNull();
  });

  it("shows version, notes, Update & Restart CTA, and Dismiss button when update is available", () => {
    const installSpy = vi.fn().mockResolvedValue(undefined);
    const dismissSpy = vi.fn();
    useUpdaterStore.setState({
      status: "available",
      updateInfo: { version: "0.2.0", notes: "Faster Rust LSP" } as never,
      installUpdate: installSpy,
      dismiss: dismissSpy,
    });

    render(<UpdateBanner />);
    const banner = screen.getByTestId("app-update-banner");
    expect(banner.textContent).toContain("Buz IDE v0.2.0 is available");
    expect(banner.textContent).toContain("Faster Rust LSP");

    fireEvent.click(screen.getByRole("button", { name: /Update & Restart/i }));
    expect(installSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle("Dismiss"));
    expect(dismissSpy).toHaveBeenCalledTimes(1);
  });

  it("displays downloading progress percentage and error state cleanly", () => {
    useUpdaterStore.setState({
      status: "downloading",
      updateInfo: { version: "0.2.0" } as never,
      progress: { percent: 65, downloaded: 6500000, total: 10000000 } as never,
    });
    const { rerender } = render(<UpdateBanner />);
    expect(screen.getByTestId("app-update-banner").textContent).toContain("65%");

    useUpdaterStore.setState({ status: "error", error: "Network unreachable" });
    rerender(<UpdateBanner />);
    expect(screen.getByText("Network unreachable")).toBeTruthy();
  });
});
