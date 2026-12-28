// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AgentChatPanel } from "./AgentChatPanel";
import { useChatStore } from "@/store/chatStore";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { usePluginStore } from "@/store/pluginStore";
import { installDomPolyfills } from "@/test/domSetup";

vi.mock("@/lib/llm", async () => {
  const actual = await vi.importActual<typeof import("@/lib/llm")>("@/lib/llm");
  return {
    ...actual,
    onLlmChunk: vi.fn().mockResolvedValue(() => {}),
    onAgentStep: vi.fn().mockResolvedValue(() => {}),
    onAgentEdit: vi.fn().mockResolvedValue(() => {}),
  };
});

installDomPolyfills();
const ORIGINAL_SEND_MESSAGE = useChatStore.getState().sendMessage;

function renderChat() {
  return render(
    <TooltipProvider>
      <AgentChatPanel />
    </TooltipProvider>
  );
}

describe("AgentChatPanel component", () => {
  beforeEach(() => {
    useConfigStore.setState({
      config: {
        editor: { chat_language: "en" },
        llm: { provider: "ollama", model: "qwen2.5-coder:7b", endpoint: "http://localhost:11434" },
      } as never,
    });
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [],
      activeTabId: null,
    });
    usePluginStore.setState({
      customPlugins: {},
      disabledIds: [],
      enabledOptionalIds: [],
    });
    useChatStore.setState({
      messages: [],
      mode: "mentor",
      permission: "read_write",
      isStreaming: false,
      activeCustomModeId: null,
      compactionSnapshot: null,
      lastCompactionStats: null,
      sendMessage: vi.fn().mockResolvedValue(undefined),
      stopStreaming: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("enforces Full Access safety gate modal: requires checkbox confirmation before elevating permission", () => {
    renderChat();
    expect(useChatStore.getState().permission).toBe("read_write");

    fireEvent.click(screen.getByTestId("agent-permission-switcher"));
    expect(screen.getByTestId("agent-permission-menu")).toBeTruthy();

    fireEvent.click(screen.getByTestId("perm-option-full-access"));
    expect(useChatStore.getState().permission).toBe("read_write");
    expect(screen.getByTestId("full-access-confirm-modal")).toBeTruthy();

    const applyBtn = screen.getByTestId("full-access-apply-btn") as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);

    fireEvent.click(screen.getByTestId("full-access-confirm-checkbox"));
    expect(applyBtn.disabled).toBe(false);

    fireEvent.click(applyBtn);
    expect(useChatStore.getState().permission).toBe("full_access");
    expect(screen.queryByTestId("full-access-confirm-modal")).toBeNull();
  });

  it("allows direct switch to Read Only without modal", () => {
    renderChat();
    fireEvent.click(screen.getByTestId("agent-permission-switcher"));
    fireEvent.click(screen.getByTestId("perm-option-read-only"));

    expect(useChatStore.getState().permission).toBe("read_only");
    expect(screen.queryByTestId("full-access-confirm-modal")).toBeNull();
  });

  it("disables Send when draft is empty and calls sendMessage on submit", () => {
    const sendSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ sendMessage: sendSpy });

    renderChat();
    const sendBtn = screen.getByRole("button", { name: /^Send$/i }) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);

    const textarea = screen.getByPlaceholderText(/Ask Buz/i);
    fireEvent.change(textarea, { target: { value: "Explain pointer ownership" } });
    expect(sendBtn.disabled).toBe(false);

    fireEvent.click(sendBtn);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][0]).toBe("Explain pointer ownership");
  });

  it("renders Stop button instead of Send while streaming and invokes stopStreaming", () => {
    const stopSpy = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ isStreaming: true, stopStreaming: stopSpy });

    renderChat();
    expect(screen.queryByRole("button", { name: /^Send$/i })).toBeNull();
    const stopBtn = screen.getByRole("button", { name: /^Stop$/i });
    fireEvent.click(stopBtn);
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });

  it("switches to Creator mode via mode switcher and renders Creator quick actions", () => {
    renderChat();
    fireEvent.click(screen.getByTestId("agent-mode-switcher"));
    expect(screen.getByTestId("agent-mode-menu")).toBeTruthy();

    fireEvent.click(screen.getByTestId("agent-mode-option-creator"));
    expect(useChatStore.getState().mode).toBe("creator");
    expect(screen.getByTestId("chat-quick-actions")).toBeTruthy();
  });

  it("renders conversation messages with expandable toolSteps timeline and context files", () => {
    useChatStore.setState({
      messages: [
        {
          id: "m1",
          role: "user",
          content: "Review main.rs",
          createdAt: 1,
          contextFiles: [],
        } as never,
        {
          id: "m2",
          role: "assistant",
          content: "Look at the ownership borrow on line 4.",
          createdAt: 2,
          contextFiles: ["src/main.rs"],
          toolSteps: [
            { stepId: "s1", label: "Read src/main.rs", status: "done", tool: "read_file", kind: "tool_call" },
          ],
        } as never,
      ],
    });

    renderChat();
    expect(screen.getByText("Review main.rs")).toBeTruthy();
    expect(screen.getByText(/ownership borrow/i)).toBeTruthy();
    expect(screen.getByText(/Context: src\/main\.rs/i)).toBeTruthy();
    expect(screen.getByTestId("agent-activity-timeline")).toBeTruthy();

    fireEvent.click(screen.getByTestId("agent-activity-toggle"));
    expect(screen.getByTestId("agent-activity-steps")).toBeTruthy();
  });

  it("renders ContextMeterBar, expands 4-category breakdown, compacts session with focus note, and supports 1-click Undo", () => {
    const code = "```ts\n" + "const x = compute(1, 2);\n".repeat(35) + "```";
    useChatStore.setState({
      mode: "coder",
      messages: [
        { id: "c1", role: "user", mode: "coder", content: "Fix src/app.ts and never touch Cargo.lock", createdAt: 1, contextFiles: ["src/app.ts"] },
        { id: "c2", role: "assistant", mode: "coder", content: "Found TS2345 error.\n" + code, createdAt: 2, contextFiles: ["src/app.ts"] },
        { id: "c3", role: "user", mode: "coder", content: "Check src/main.ts too", createdAt: 3, contextFiles: ["src/main.ts"] },
        { id: "c4", role: "assistant", mode: "coder", content: "Checked src/main.ts.\n" + code, createdAt: 4, contextFiles: ["src/main.ts"] },
        { id: "c5", role: "user", mode: "coder", content: "Run tests now", createdAt: 5, contextFiles: [] },
        { id: "c6", role: "assistant", mode: "coder", content: "All tests pass.", createdAt: 6, contextFiles: [] },
      ] as never,
    });

    renderChat();
    expect(screen.getByTestId("context-meter-bar")).toBeTruthy();
    expect(screen.getByTestId("context-meter-percent")).toBeTruthy();

    // Expand breakdown popover
    fireEvent.click(screen.getByTestId("context-meter-toggle"));
    expect(screen.getByTestId("context-breakdown-panel")).toBeTruthy();

    // Enter focus note and click Compact Now
    fireEvent.change(screen.getByTestId("compact-focus-input"), {
      target: { value: "Keep TS2345 fix" },
    });
    fireEvent.click(screen.getByTestId("compact-with-focus-btn"));

    // Verify compaction succeeded, savings banner + checkpoint badge + Undo button appear
    expect(useChatStore.getState().messages.length).toBeLessThan(6);
    expect(useChatStore.getState().messages[0].isCompactionCheckpoint).toBe(true);
    expect(screen.getByTestId("compaction-savings-banner")).toBeTruthy();
    expect(screen.getByTestId("compaction-checkpoint-badge")).toBeTruthy();
    expect(screen.getByTestId("undo-compaction-btn")).toBeTruthy();

    // Click Undo and verify full transcript is restored
    fireEvent.click(screen.getByTestId("undo-compaction-btn"));
    expect(useChatStore.getState().messages.length).toBe(6);
    expect(screen.queryByTestId("compaction-savings-banner")).toBeNull();
  });

  it("keeps gauge click-only (no hover title, no outer Compact button), closes on Escape/outside click, and disables Compact with <5 msgs", () => {
    renderChat();
    const toggle = screen.getByTestId("context-meter-toggle");
    // No hover title attribute & no outer Compact button
    expect(toggle.getAttribute("title")).toBeNull();
    // Floating borderless gauge (no boxed button border/fill) with bold percentage
    expect(toggle.className).toContain("bg-transparent");
    expect(toggle.className).not.toContain("border-border");
    expect(screen.getByTestId("context-meter-percent").className).toContain("font-bold");
    expect(screen.queryByTestId("compact-session-btn")).toBeNull();
    expect(screen.getByTestId("context-gauge-arc")).toBeTruthy();
    expect(screen.getByTestId("context-gauge-needle")).toBeTruthy();

    // Hovering must NOT open the popover
    fireEvent.mouseEnter(toggle);
    expect(screen.queryByTestId("context-breakdown-panel")).toBeNull();

    // Clicking opens popover; with 0 messages, input & Compact are disabled with clear hint
    fireEvent.click(toggle);
    expect(screen.getByTestId("context-breakdown-panel")).toBeTruthy();
    const input = screen.getByTestId("compact-focus-input") as HTMLInputElement;
    const compactBtn = screen.getByTestId("compact-with-focus-btn") as HTMLButtonElement;
    expect(input.disabled).toBe(true);
    expect(compactBtn.disabled).toBe(true);
    expect(input.placeholder).toContain("5+");

    // Escape closes popover
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("context-breakdown-panel")).toBeNull();

    // Re-open and close by clicking outside
    fireEvent.click(toggle);
    expect(screen.getByTestId("context-breakdown-panel")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("context-breakdown-panel")).toBeNull();
  });

  it("supports Enter-to-compact, Arabic RTL labels, and locks Compact/Undo while streaming", () => {
    const code = "```ts\n" + "const y = calc(1, 2);\n".repeat(35) + "```";
    useConfigStore.setState({
      config: {
        editor: { chat_language: "ar" },
        llm: { provider: "ollama", model: "qwen2.5-coder:7b", endpoint: "http://localhost:11434" },
      } as never,
    });
    useChatStore.setState({
      mode: "coder",
      messages: [
        { id: "a1", role: "user", mode: "coder", content: "عدّل src/app.ts", createdAt: 1, contextFiles: ["src/app.ts"] },
        { id: "a2", role: "assistant", mode: "coder", content: "تم الفحص\n" + code, createdAt: 2, contextFiles: ["src/app.ts"] },
        { id: "a3", role: "user", mode: "coder", content: "راجع src/main.ts", createdAt: 3, contextFiles: ["src/main.ts"] },
        { id: "a4", role: "assistant", mode: "coder", content: "جاهز\n" + code, createdAt: 4, contextFiles: ["src/main.ts"] },
        { id: "a5", role: "user", mode: "coder", content: "شغل الاختبارات", createdAt: 5, contextFiles: [] },
        { id: "a6", role: "assistant", mode: "coder", content: "نجحت الاختبارات", createdAt: 6, contextFiles: [] },
      ] as never,
    });

    renderChat();
    fireEvent.click(screen.getByTestId("context-meter-toggle"));
    const panel = screen.getByTestId("context-breakdown-panel");
    expect(panel.getAttribute("dir")).toBe("rtl");
    expect(panel.textContent).toContain("السياق");
    expect(panel.textContent).toContain("النظام");
    expect(panel.textContent).toContain("المحادثة");
    expect(panel.textContent).toContain("ضغط");

    // Compact via Enter key in focus input
    const input = screen.getByTestId("compact-focus-input");
    fireEvent.change(input, { target: { value: "احتفظ بتعديلات app.ts" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByTestId("context-breakdown-panel")).toBeNull();
    expect(screen.getByTestId("compaction-savings-banner")).toBeTruthy();
    expect(screen.getByTestId("undo-compaction-btn").textContent).toContain("تراجع");

    // Streaming disables Undo button
    act(() => {
      useChatStore.setState({ isStreaming: true });
    });
    expect((screen.getByTestId("undo-compaction-btn") as HTMLButtonElement).disabled).toBe(true);
    expect(useChatStore.getState().compactSession()).toBeNull();
    expect(useChatStore.getState().undoCompaction()).toBe(false);
  });

  it("clears stale compactionSnapshot and savings banner when a new message is sent", async () => {
    const code = "```ts\n" + "const z = run(1, 2);\n".repeat(35) + "```";
    // Restore real sendMessage from store prototype by calling compactSession then triggering store state
    const realSend = useChatStore.getState().sendMessage;
    expect(realSend).toBeDefined();

    useChatStore.setState({
      mode: "coder",
      isStreaming: false,
      messages: [
        { id: "s1", role: "user", mode: "coder", content: "Fix src/app.ts", createdAt: 1, contextFiles: ["src/app.ts"] },
        { id: "s2", role: "assistant", mode: "coder", content: "Done\n" + code, createdAt: 2, contextFiles: ["src/app.ts"] },
        { id: "s3", role: "user", mode: "coder", content: "Check src/main.ts", createdAt: 3, contextFiles: ["src/main.ts"] },
        { id: "s4", role: "assistant", mode: "coder", content: "Checked\n" + code, createdAt: 4, contextFiles: ["src/main.ts"] },
        { id: "s5", role: "user", mode: "coder", content: "Verify build", createdAt: 5, contextFiles: [] },
        { id: "s6", role: "assistant", mode: "coder", content: "Build green", createdAt: 6, contextFiles: [] },
      ] as never,
    });

    const stats = useChatStore.getState().compactSession("Keep app.ts");
    expect(stats).not.toBeNull();
    expect(useChatStore.getState().compactionSnapshot).not.toBeNull();

    // Invoke real sendMessage (captured before beforeEach mock)
    useChatStore.setState({ sendMessage: ORIGINAL_SEND_MESSAGE });
    await useChatStore.getState().sendMessage("Continue to next task");
    expect(useChatStore.getState().compactionSnapshot).toBeNull();
    expect(useChatStore.getState().lastCompactionStats).toBeNull();
    expect(useChatStore.getState().undoCompaction()).toBe(false);
    useChatStore.getState().clearChat();
  });

  it("captures exact provider usage from handleChunkEvent, renders Exact + Cached in popover, and resets on compaction/mode switch", () => {
    useConfigStore.setState({
      config: {
        ...useConfigStore.getState().config,
        editor: {
          ...useConfigStore.getState().config?.editor,
          chat_language: "en",
        },
        llm: {
          provider: "openrouter",
          model: "anthropic/claude-3.5-sonnet",
          base_url: "https://openrouter.ai/api/v1",
          api_key: "",
        },
      } as never,
    });
    useChatStore.setState({
      mode: "coder",
      isStreaming: true,
      activeRequestId: "req-exact-1",
      lastReportedUsage: null,
      health: {
        reachable: true,
        provider: "openrouter",
        model: "anthropic/claude-3.5-sonnet",
        availableModels: ["anthropic/claude-3.5-sonnet"],
        error: null,
        activeContextLength: 200_000,
        modelContextLengths: { "anthropic/claude-3.5-sonnet": 200_000 },
      },
      messages: [
        { id: "m1", role: "user", mode: "coder", content: "Audit src/app.ts", createdAt: 1, contextFiles: ["src/app.ts"] },
        { id: "m2", role: "assistant", mode: "coder", content: "Audited app.ts thoroughly.\n" + "const line = compute(1, 2);\n".repeat(40), createdAt: 2, contextFiles: ["src/app.ts"] },
        { id: "m3", role: "user", mode: "coder", content: "Check src/db.ts", createdAt: 3, contextFiles: ["src/db.ts"] },
        { id: "m4", role: "assistant", mode: "coder", content: "Checked db.ts queries.\n" + "const query = selectRows();\n".repeat(40), createdAt: 4, contextFiles: ["src/db.ts"] },
        { id: "m5", role: "user", mode: "coder", content: "Verify src/auth.ts", createdAt: 5, contextFiles: ["src/auth.ts"] },
        { id: "req-exact-1", role: "assistant", mode: "coder", content: "", isStreaming: true, createdAt: 6, contextFiles: [] },
      ] as never,
    });

    renderChat();

    // Before done event with usage -> Est.
    fireEvent.click(screen.getByTestId("context-meter-toggle"));
    expect(screen.getByTestId("context-telemetry-source").getAttribute("data-source")).toBe("estimate");
    expect(screen.getByTestId("context-telemetry-source").textContent).toBe("Est.");
    expect(screen.queryByTestId("context-cached-tokens")).toBeNull();

    // Deliver final chunk with exact provider usage (90k / 180k usable = 50%) + 32k cached
    act(() => {
      useChatStore.getState().handleChunkEvent({
        requestId: "req-exact-1",
        delta: "All checks passed.",
        done: true,
        error: null,
        contextFiles: ["src/db.ts"],
        usage: {
          promptTokens: 86_000,
          completionTokens: 4_000,
          totalTokens: 90_000,
          cachedTokens: 32_000,
        },
      });
    });

    expect(useChatStore.getState().lastReportedUsage?.usage.totalTokens).toBe(90_000);
    expect(screen.getByTestId("context-meter-percent").textContent).toBe("50%");
    expect(screen.getByTestId("context-telemetry-source").getAttribute("data-source")).toBe("exact");
    expect(screen.getByTestId("context-telemetry-source").textContent).toBe("Exact");
    expect(screen.getByTestId("context-meter-readout").textContent).toContain("90.0k / 180k");
    expect(screen.getByTestId("context-cached-tokens").textContent).toContain("32.0k");

    // Compacting clears stale lastReportedUsage and reverts cleanly to Est.
    act(() => {
      useChatStore.getState().compactSession();
    });
    expect(useChatStore.getState().lastReportedUsage).toBeNull();
    expect(screen.getByTestId("context-telemetry-source").getAttribute("data-source")).toBe("estimate");
    expect(screen.queryByTestId("context-cached-tokens")).toBeNull();

    // Arabic labels for Exact & Cached
    act(() => {
      useConfigStore.setState({
        config: {
          ...useConfigStore.getState().config,
          editor: {
            ...useConfigStore.getState().config?.editor,
            chat_language: "ar",
          },
        } as never,
      });
      useChatStore.setState({
        lastReportedUsage: {
          usage: { promptTokens: 50_000, completionTokens: 4_000, totalTokens: 54_000, cachedTokens: 12_000 },
          mode: "coder",
          customModeId: null,
          model: "anthropic/claude-3.5-sonnet",
          messageCountAtReport: 1,
          recordedAt: Date.now(),
        },
      });
    });
    expect(screen.getByTestId("context-telemetry-source").textContent).toBe("فعلي");
    expect(screen.getByTestId("context-cached-tokens").textContent).toContain("مخبأ");

    // Switching mode resets lastReportedUsage
    act(() => {
      useChatStore.getState().setMode("mentor");
    });
    expect(useChatStore.getState().lastReportedUsage).toBeNull();
  });
});
