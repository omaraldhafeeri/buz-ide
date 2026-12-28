// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LivePreviewPanel } from "./LivePreviewPanel";
import { useWorkspaceStore } from "@/store/workspaceStore";
import * as previewLib from "@/lib/preview";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

installDomPolyfills();

describe("LivePreviewPanel component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useWorkspaceStore.setState({
      livePreviewUrl: "http://127.0.0.1:4173/index.html",
      livePreviewBaseUrl: "http://127.0.0.1:4173",
      livePreviewPort: 4173,
      livePreviewReloadKey: 1,
      livePreviewCssTick: 0,
      livePreviewMaximized: false,
      showExplorer: true,
      showAgentPanel: true,
      showTerminal: false,
      openTabs: [],
      activeTabId: null,
      setLivePreviewUrl: vi.fn(),
      reloadLivePreview: vi.fn(),
      setLivePreviewMaximized: vi.fn(),
      closeLivePreview: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders preview iframe, updates metadata from postMessage, navigates URLs, switches viewports, reloads, maximizes, opens externally, and closes", async () => {
    const setLivePreviewUrl = vi.fn();
    const reloadLivePreview = vi.fn();
    const setLivePreviewMaximized = vi.fn();
    const closeLivePreview = vi.fn().mockResolvedValue(undefined);
    const openExtSpy = vi.spyOn(previewLib, "openExternalPreviewUrl").mockResolvedValue(undefined);

    useWorkspaceStore.setState({
      setLivePreviewUrl,
      reloadLivePreview,
      setLivePreviewMaximized,
      closeLivePreview,
    });

    const { container } = render(
      <TooltipProvider>
        <LivePreviewPanel />
      </TooltipProvider>
    );

    const iframe = container.querySelector("iframe");
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute("src")).toContain("http://127.0.0.1:4173/index.html");
    expect(iframe?.getAttribute("src")).toContain("_buz_r=1");

    // Post page title metadata from previewed document
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "buz-preview-meta", title: "My App Preview", favicon: "" },
      })
    );
    expect(screen.getByText("My App Preview")).toBeTruthy();

    // Post navigation event from iframe
    fireEvent(
      window,
      new MessageEvent("message", {
        data: { type: "buz-preview-nav", url: "http://127.0.0.1:4173/about.html" },
      })
    );

    // Edit URL input and submit form
    const urlInput = screen.getByLabelText("Live Preview URL") as HTMLInputElement;
    fireEvent.change(urlInput, { target: { value: "/docs.html" } });
    fireEvent.submit(urlInput.closest("form")!);
    expect(setLivePreviewUrl).toHaveBeenCalledWith("http://127.0.0.1:4173/docs.html");

    // Click toolbar buttons: Close, Reload, Desktop, Tablet, Mobile, Rotate, Maximize, Open External
    const buttons = screen.getAllByRole("button");
    // Order: [0: Close, 1: Reload, 2: Desktop, 3: Tablet, 4: Mobile, 5: Maximize, 6: Open External]
    fireEvent.click(buttons[1]); // Reload
    expect(reloadLivePreview).toHaveBeenCalledTimes(2);

    fireEvent.click(buttons[3]); // Tablet (reveals Rotate button)
    const buttonsWithRotate = screen.getAllByRole("button");
    fireEvent.click(buttonsWithRotate[5]); // Rotate
    fireEvent.click(buttonsWithRotate[4]); // Mobile
    fireEvent.click(buttonsWithRotate[2]); // Desktop

    const afterDesktopBtns = screen.getAllByRole("button");
    fireEvent.click(afterDesktopBtns[afterDesktopBtns.length - 2]); // Maximize
    expect(useWorkspaceStore.getState().livePreviewMaximized).toBe(true);
    fireEvent.click(afterDesktopBtns[afterDesktopBtns.length - 2]); // Restore
    expect(useWorkspaceStore.getState().livePreviewMaximized).toBe(false);

    fireEvent.click(afterDesktopBtns[afterDesktopBtns.length - 1]); // Open External
    await waitFor(() => expect(openExtSpy).toHaveBeenCalled());

    fireEvent.click(afterDesktopBtns[0]); // Close
    await waitFor(() => expect(closeLivePreview).toHaveBeenCalledTimes(1));
  });
});
