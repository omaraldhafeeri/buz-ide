// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CodeMirrorView, dispatchEditorCommand } from "./CodeMirrorView";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore, type OpenTab } from "@/store/workspaceStore";
import { useLspStore } from "@/store/lspStore";
import { useDapStore } from "@/store/dapStore";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@/lib/lsp", () => ({
  getLspLanguageId: vi.fn(() => null),
  lspDidOpen: vi.fn().mockResolvedValue(undefined),
  lspDidChange: vi.fn().mockResolvedValue(undefined),
  lspDidClose: vi.fn().mockResolvedValue(undefined),
  lspDefinition: vi.fn().mockResolvedValue(null),
  lspRestart: vi.fn().mockResolvedValue(undefined),
  normalizeLspPath: (p: string) => p,
}));

installDomPolyfills();

const SAMPLE_TAB: OpenTab = {
  id: "tab-main",
  name: "main.rs",
  path: "/workspace/demo/src/main.rs",
  content: 'fn main() {\n    println!("hello buz");\n}\n',
  savedContent: 'fn main() {\n    println!("hello buz");\n}\n',
  dirty: false,
  language: "rust",
} as OpenTab;

describe("CodeMirrorView component", () => {
  beforeEach(() => {
    useConfigStore.setState({
      config: {
        editor: {
          font_size: 14,
          tab_size: 2,
          word_wrap: false,
          line_numbers: true,
          auto_save: true,
          font_family: "JetBrains Mono",
          chat_language: "en",
        },
      } as never,
      editorZoomOffset: 0,
    });
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [SAMPLE_TAB],
      activeTabId: SAMPLE_TAB.id,
      updateTabContent: vi.fn(),
    });
    useLspStore.setState({
      diagnosticsByPath: {},
      serverStatusByLang: {},
    } as never);
    useDapStore.setState({
      breakpointsByPath: {},
    } as never);
  });

  it("mounts CodeMirror 6 editor with file content, responsive status bar, and Find bar command", () => {
    const { container } = render(
      <TooltipProvider>
        <CodeMirrorView tab={SAMPLE_TAB} />
      </TooltipProvider>
    );

    expect(container.querySelector(".cm-editor")).toBeTruthy();
    expect(container.querySelector(".buz-statusbar-container")).toBeTruthy();
    expect(screen.getByText(/Ln 1, Col 1/i)).toBeTruthy();
    expect(screen.getByText(/14px/i)).toBeTruthy();

    // Dispatch Ctrl+F / find editor command and verify Find input appears
    act(() => {
      dispatchEditorCommand("find");
    });
    const findInput = screen.getByPlaceholderText(/Find/i);
    expect(findInput).toBeTruthy();

    fireEvent.keyDown(findInput, { key: "Escape" });
    expect(screen.queryByPlaceholderText(/Find/i)).toBeNull();
  });
});
