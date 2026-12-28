// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DebugToolbar } from "./DebugToolbar";
import { useDapStore } from "@/store/dapStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useChatStore } from "@/store/chatStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("DebugToolbar component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      openTabs: [],
      activeTabId: null,
      showAgentPanel: false,
      toggleAgentPanel: vi.fn(),
    });
    useChatStore.setState({
      sendMessage: vi.fn().mockResolvedValue(undefined),
    });
    useDapStore.setState({
      status: "idle",
      stopReason: null,
      stackFrames: [],
      scopes: [],
      sendControl: vi.fn().mockResolvedValue(undefined),
      startDebugging: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders nothing when debugger is idle or terminated", () => {
    const { container } = render(
      <TooltipProvider>
        <DebugToolbar />
      </TooltipProvider>
    );
    expect(container.firstChild).toBeNull();
  });

  it("dispatches Continue, Step Over (next), Step Into, Step Out, Stop when paused, and Pause when running", () => {
    const controlSpy = vi.fn().mockResolvedValue(undefined);
    useDapStore.setState({
      status: "paused",
      stopReason: "breakpoint",
      sendControl: controlSpy,
    });

    const { rerender } = render(
      <TooltipProvider>
        <DebugToolbar />
      </TooltipProvider>
    );
    expect(screen.getByTestId("dap-debug-toolbar")).toBeTruthy();

    fireEvent.click(screen.getByTestId("dap-btn-continue"));
    expect(controlSpy).toHaveBeenCalledWith("continue");

    fireEvent.click(screen.getByTestId("dap-btn-step-over"));
    expect(controlSpy).toHaveBeenCalledWith("next");

    fireEvent.click(screen.getByTestId("dap-btn-step-into"));
    expect(controlSpy).toHaveBeenCalledWith("stepIn");

    fireEvent.click(screen.getByTestId("dap-btn-step-out"));
    expect(controlSpy).toHaveBeenCalledWith("stepOut");

    fireEvent.click(screen.getByTestId("dap-btn-stop"));
    expect(controlSpy).toHaveBeenCalledWith("stop");

    useDapStore.setState({ status: "running" });
    rerender(
      <TooltipProvider>
        <DebugToolbar />
      </TooltipProvider>
    );
    fireEvent.click(screen.getByTestId("dap-btn-pause"));
    expect(controlSpy).toHaveBeenCalledWith("pause");
  });
});
