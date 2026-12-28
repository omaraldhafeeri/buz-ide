// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TerminalPanel } from "./TerminalPanel";
import { useTerminalStore } from "@/store/terminalStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { installDomPolyfills } from "@/test/domSetup";

// Mock native xterm canvas renderer cleanly (jsdom has no canvas/WebGL)
vi.mock("@xterm/xterm", () => {
  class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    buffer = {
      active: {
        type: "normal",
        viewportY: 0,
        length: 0,
        getLine: () => null,
      },
    };
    loadAddon = vi.fn();
    open = vi.fn();
    write = vi.fn();
    writeln = vi.fn();
    clear = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    onData = vi.fn(() => ({ dispose: vi.fn() }));
    onResize = vi.fn(() => ({ dispose: vi.fn() }));
    onRender = vi.fn(() => ({ dispose: vi.fn() }));
    onScroll = vi.fn(() => ({ dispose: vi.fn() }));
    onWriteParsed = vi.fn(() => ({ dispose: vi.fn() }));
    onSelectionChange = vi.fn(() => ({ dispose: vi.fn() }));
    getSelection = vi.fn(() => "");
    selectAll = vi.fn();
    attachCustomKeyEventHandler = vi.fn();
  }
  return { Terminal: MockTerminal };
});

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit = vi.fn();
    proposeDimensions = vi.fn(() => ({ cols: 80, rows: 24 }));
  },
}));

vi.mock("@/lib/terminal", () => ({
  listenPtyOutput: vi.fn().mockResolvedValue(() => {}),
  ptySpawn: vi.fn().mockResolvedValue(undefined),
  ptyWrite: vi.fn().mockResolvedValue(undefined),
  ptyResize: vi.fn().mockResolvedValue(undefined),
  ptyKill: vi.fn().mockResolvedValue(undefined),
  ptySetActive: vi.fn().mockResolvedValue(undefined),
}));

installDomPolyfills();

describe("TerminalPanel component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      toggleTerminal: vi.fn(),
    });
    useConfigStore.setState({
      config: {
        editor: { chat_language: "en", font_family: "JetBrains Mono" },
        terminal: { position: "bottom" },
      } as never,
    });
    useTerminalStore.setState({
      tabs: [{ id: "term-1", title: "Terminal 1", createdAt: 1 }],
      activeTabId: "term-1",
      nextIndex: 2,
      createTab: vi.fn(() => ({ id: "term-2", title: "Terminal 2", createdAt: 2 })),
      closeTab: vi.fn(() => "term-1"),
      setActiveTab: vi.fn(),
      renameTab: vi.fn(),
    });
  });

  it("renders session tab, UTF-8 RTL badge, and creates a new terminal tab on click", () => {
    const createSpy = vi.fn(() => ({ id: "term-2", title: "Terminal 2", createdAt: 2 }));
    useTerminalStore.setState({ createTab: createSpy });

    render(
      <TooltipProvider>
        <TerminalPanel />
      </TooltipProvider>
    );

    expect(screen.getByText("Terminal 1")).toBeTruthy();
    expect(screen.getByText(/UTF-8 · RTL/i)).toBeTruthy();

    const newTabBtn = screen.getByLabelText("New Terminal");
    fireEvent.click(newTabBtn);
    expect(createSpy).toHaveBeenCalledTimes(1);
  });
});
