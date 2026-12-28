// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkspaceLayout } from "./WorkspaceLayout";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { useGitStore } from "@/store/gitStore";
import { useDapStore } from "@/store/dapStore";
import { useTodoStore } from "@/store/todoStore";
import { useChatStore } from "@/store/chatStore";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@/components/editor/CodeMirrorView", () => ({
  CodeMirrorView: ({ tab }: { tab: { name: string } }) => (
    <div data-testid="mock-codemirror">{tab.name}</div>
  ),
}));
vi.mock("@/components/terminal/TerminalPanel", () => ({
  TerminalPanel: () => <div data-testid="mock-terminal">Terminal</div>,
}));
vi.mock("@/components/chat/AgentChatPanel", () => ({
  AgentChatPanel: () => <div data-testid="mock-agent-chat">AgentChat</div>,
}));

installDomPolyfills();

describe("WorkspaceLayout component", () => {
  beforeEach(() => {
    useConfigStore.setState({
      config: {
        editor: { chat_language: "en" },
        timers: { max_sub_splits_per_task: 2 },
        terminal: { position: "bottom" },
      } as never,
    });
    useGitStore.setState({ status: null, refresh: vi.fn().mockResolvedValue(undefined) });
    useDapStore.setState({ status: "idle" });
    useTodoStore.setState({ tasks: [], isGenerating: false, isSyncing: false, error: null });
    useChatStore.setState({ messages: [], isStreaming: false });
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      rootName: "demo",
      fileTree: [],
      openTabs: [],
      activeTabId: null,
      showExplorer: true,
      activeSidebarView: "explorer",
      showTerminal: false,
      showAgentPanel: true,
      livePreviewOpen: false,
      splitDirection: "none",
      activeGroup: "primary",
      primaryTabIds: [],
      secondaryTabIds: [],
      primaryActiveTabId: null,
      secondaryActiveTabId: null,
    });
  });

  it("renders 3-pane IDE layout with empty-editor hint and switches to active file tab when opened", () => {
    const { rerender } = render(
      <TooltipProvider>
        <WorkspaceLayout />
      </TooltipProvider>
    );

    expect(screen.getByLabelText("Activity Bar")).toBeTruthy();
    expect(screen.getByText(/Select a file from Explorer or press Ctrl\+N/i)).toBeTruthy();
    expect(screen.getByTestId("mock-agent-chat")).toBeTruthy();

    useWorkspaceStore.setState({
      openTabs: [
        {
          id: "t1",
          name: "index.ts",
          path: "/workspace/demo/index.ts",
          content: "export const ok = true;",
          dirty: false,
        } as never,
      ],
      activeTabId: "t1",
    });

    rerender(
      <TooltipProvider>
        <WorkspaceLayout />
      </TooltipProvider>
    );

    expect(screen.getByTestId("editor-group-primary")).toBeTruthy();
    expect(screen.getByTestId("mock-codemirror").textContent).toBe("index.ts");

    // Switching sidebar view via ActivityBar renders SearchPanel
    fireEvent.click(screen.getByTestId("activity-search"));
    expect(screen.getByPlaceholderText(/Search in files/i)).toBeTruthy();
  });
});
