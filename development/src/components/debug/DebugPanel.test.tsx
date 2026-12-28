// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DebugPanel } from "./DebugPanel";
import { useDapStore } from "@/store/dapStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("DebugPanel component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      openTabs: [
        {
          id: "tab-1",
          kind: "file",
          name: "main.py",
          path: "/workspace/demo/main.py",
          content: "x = 42\nprint(x)",
          dirty: false,
        } as never,
      ],
      activeTabId: "tab-1",
      openFile: vi.fn().mockResolvedValue(undefined),
      openFileAtLocation: vi.fn().mockResolvedValue(undefined),
    });
    useDapStore.setState({
      status: "idle",
      stopReason: null,
      stopDescription: null,
      threads: [],
      activeThreadId: undefined,
      activeFrameId: null,
      scopes: [],
      childrenByRef: {},
      stackFrames: [],
      breakpointsByPath: {},
      exceptionFilters: { raised: false, uncaught: true },
      watches: [],
      consoleEntries: [],
      launchConfigs: [],
      adapters: [],
      disassembly: [],
      memoryDump: null,
      lastError: null,
      loadAdapters: vi.fn().mockResolvedValue(undefined),
      loadLaunchConfigs: vi.fn().mockResolvedValue(undefined),
      setSelectedLaunchConfig: vi.fn(),
      initLaunchJson: vi.fn().mockResolvedValue("/workspace/demo/.buz/launch.json"),
      installAdapter: vi.fn().mockResolvedValue(undefined),
      expandVariable: vi.fn().mockResolvedValue(undefined),
      setVariableValue: vi.fn().mockResolvedValue(undefined),
      addWatch: vi.fn().mockResolvedValue(undefined),
      removeWatch: vi.fn(),
      selectThread: vi.fn().mockResolvedValue(undefined),
      selectFrame: vi.fn().mockResolvedValue(undefined),
      toggleBreakpointEnabled: vi.fn().mockResolvedValue(undefined),
      removeBreakpoint: vi.fn().mockResolvedValue(undefined),
      clearAllBreakpoints: vi.fn().mockResolvedValue(undefined),
      toggleExceptionFilter: vi.fn().mockResolvedValue(undefined),
      updateBreakpointConfig: vi.fn().mockResolvedValue(undefined),
      evalConsole: vi.fn().mockResolvedValue(undefined),
      clearConsole: vi.fn(),
      loadMemoryAndDisassembly: vi.fn().mockResolvedValue(undefined),
      startDebugging: vi.fn().mockResolvedValue(undefined),
      sendControl: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders paused state, expands/edits/copies variables, switches threads/frames, evaluates console, and toggles Disassembly/Hex tabs", async () => {
    const expandVariable = vi.fn().mockResolvedValue(undefined);
    const setVariableValue = vi.fn().mockResolvedValue(undefined);
    const selectThread = vi.fn().mockResolvedValue(undefined);
    const selectFrame = vi.fn().mockResolvedValue(undefined);
    const openFileAtLocation = vi.fn().mockResolvedValue(undefined);
    const evalConsole = vi.fn().mockResolvedValue(undefined);
    const clearConsole = vi.fn();
    const loadMemoryAndDisassembly = vi.fn().mockResolvedValue(undefined);
    const sendControl = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    useWorkspaceStore.setState({ openFileAtLocation });
    useDapStore.setState({
      status: "paused",
      stopReason: "exception",
      stopDescription: "ZeroDivisionError: division by zero",
      threads: [
        { id: 1, name: "MainThread" },
        { id: 2, name: "Worker-1" },
      ] as never,
      activeThreadId: 1,
      activeFrameId: 1,
      scopes: [
        {
          name: "Locals",
          variablesReference: 10,
          expensive: false,
          variables: [
            { name: "counter", value: "42", type: "int", variablesReference: 0 },
            { name: "user", value: "{...}", type: "dict", variablesReference: 20 },
          ],
        },
      ] as never,
      childrenByRef: {
        20: [{ name: "role", value: "'admin'", type: "str", variablesReference: 0 }],
      } as never,
      stackFrames: [
        { id: 1, name: "main", line: 2, column: 1, sourceName: "main.py", sourcePath: "/workspace/demo/main.py" },
        { id: 2, name: "helper", line: 10, column: 1, sourceName: "utils.py", sourcePath: "/workspace/demo/utils.py" },
      ] as never,
      watches: [{ id: "w1", expression: "counter * 2", result: "84" }] as never,
      consoleEntries: [{ id: "c1", kind: "output", text: "hello" }] as never,
      disassembly: [{ address: "0x1000", instruction: "MOV EAX, 1" }] as never,
      memoryDump: { address: "0x1000", hexRows: ["48 69"], asciiRows: ["Hi"] } as never,
      expandVariable,
      setVariableValue,
      selectThread,
      selectFrame,
      evalConsole,
      clearConsole,
      loadMemoryAndDisassembly,
      sendControl,
    });

    render(<DebugPanel />);
    expect(screen.getByTestId("dap-debug-panel")).toBeTruthy();
    expect(screen.getByTestId("dap-exception-banner")).toBeTruthy();

    // Expand nested variable
    fireEvent.click(screen.getByTestId("dap-var-expand-user"));
    expect(expandVariable).toHaveBeenCalledWith(20);

    // Copy variable value
    fireEvent.click(screen.getByTestId("dap-var-copy-counter"));
    expect(writeText).toHaveBeenCalledWith("42");

    // Edit variable inline and save
    fireEvent.click(screen.getByTestId("dap-var-edit-counter"));
    fireEvent.change(screen.getByTestId("dap-var-input-counter"), { target: { value: "99" } });
    fireEvent.click(screen.getByTestId("dap-var-save-counter"));
    await waitFor(() => expect(setVariableValue).toHaveBeenCalledWith(10, "counter", "99"));

    // Switch thread & click stack frame
    fireEvent.change(screen.getByTestId("dap-thread-select"), { target: { value: "2" } });
    expect(selectThread).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByText("helper"));
    expect(selectFrame).toHaveBeenCalledWith(2);
    expect(openFileAtLocation).toHaveBeenCalledWith("/workspace/demo/utils.py", 10, 1);

    // Evaluate console expression & clear console
    fireEvent.change(screen.getByTestId("dap-console-input"), { target: { value: "len(user)" } });
    fireEvent.click(screen.getByTestId("dap-console-eval-btn"));
    expect(evalConsole).toHaveBeenCalledWith("len(user)");
    fireEvent.click(screen.getByTitle(/Clear Debug Console/i));
    expect(clearConsole).toHaveBeenCalledTimes(1);

    // Open Memory & Disassembly section, toggle Hex/Disasm tabs and refresh memory
    fireEvent.click(screen.getByText(/Disassembly/i));
    fireEvent.click(screen.getByTestId("dap-tab-hex"));
    expect(screen.getByTestId("dap-hex-dump")).toBeTruthy();
    fireEvent.click(screen.getByTestId("dap-tab-disasm"));
    expect(screen.getByTestId("dap-disasm-list")).toBeTruthy();
    fireEvent.click(screen.getByTitle(/Refresh disassembly and memory dump/i));
    expect(loadMemoryAndDisassembly).toHaveBeenCalledTimes(2);

    // Stop button when paused
    fireEvent.click(screen.getByTestId("dap-start-stop-btn"));
    expect(sendControl).toHaveBeenCalledWith("stop");
  });

  it("handles launch config selection, launch.json init, Start Debugging, adapter install, watch add/remove, and breakpoint actions", async () => {
    const setSelectedLaunchConfig = vi.fn();
    const initLaunchJson = vi.fn().mockResolvedValue("/workspace/demo/.buz/launch.json");
    const openFile = vi.fn().mockResolvedValue(undefined);
    const startDebugging = vi.fn().mockResolvedValue(undefined);
    const installAdapter = vi.fn().mockResolvedValue(undefined);
    const addWatch = vi.fn().mockResolvedValue(undefined);
    const removeWatch = vi.fn();
    const toggleExceptionFilter = vi.fn().mockResolvedValue(undefined);
    const toggleBreakpointEnabled = vi.fn().mockResolvedValue(undefined);
    const updateBreakpointConfig = vi.fn().mockResolvedValue(undefined);
    const removeBreakpoint = vi.fn().mockResolvedValue(undefined);
    const clearAllBreakpoints = vi.fn().mockResolvedValue(undefined);

    useWorkspaceStore.setState({ openFile });
    useDapStore.setState({
      launchConfigs: [
        { name: "Python: Current File", type: "python", request: "launch" },
        { name: "C++: GDB", type: "gdb", request: "launch" },
      ] as never,
      adapters: [
        { id: "debugpy", name: "Python (debugpy)", available: false, installable: true },
      ] as never,
      watches: [{ id: "w1", expression: "x + 1", result: "43" }] as never,
      breakpointsByPath: {
        "/workspace/demo/main.py": [{ id: "bp-1", path: "/workspace/demo/main.py", line: 2, enabled: true }],
      } as never,
      setSelectedLaunchConfig,
      initLaunchJson,
      startDebugging,
      installAdapter,
      addWatch,
      removeWatch,
      toggleExceptionFilter,
      toggleBreakpointEnabled,
      updateBreakpointConfig,
      removeBreakpoint,
      clearAllBreakpoints,
    });

    render(<DebugPanel />);

    // Select launch config, open launch.json, start debugging
    fireEvent.change(screen.getByTestId("dap-launch-config-select"), { target: { value: "C++: GDB" } });
    expect(setSelectedLaunchConfig).toHaveBeenCalledWith("C++: GDB");

    fireEvent.click(screen.getByTestId("dap-launch-json-btn"));
    await waitFor(() => expect(initLaunchJson).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByTestId("dap-start-stop-btn"));
    await waitFor(() => expect(startDebugging).toHaveBeenCalledTimes(1));

    // Install debugpy button when adapter unavailable
    const installBtn = screen.queryByTestId("dap-install-debugpy-btn");
    if (installBtn) {
      fireEvent.click(installBtn);
      expect(installAdapter).toHaveBeenCalledWith("debugpy");
    }

    // Add and remove watch expression
    fireEvent.change(screen.getByTestId("dap-watch-input"), { target: { value: "y * 3" } });
    fireEvent.click(screen.getByTestId("dap-watch-add-btn"));
    expect(addWatch).toHaveBeenCalledWith("y * 3");
    fireEvent.click(screen.getByLabelText("Remove watch x + 1"));
    expect(removeWatch).toHaveBeenCalledWith("w1");

    // Toggle both exception filters
    fireEvent.click(screen.getByTestId("dap-ex-raised"));
    expect(toggleExceptionFilter).toHaveBeenCalledWith("raised");
    fireEvent.click(screen.getByTestId("dap-ex-uncaught"));
    expect(toggleExceptionFilter).toHaveBeenCalledWith("uncaught");

    // Edit breakpoint condition + hit count + logpoint + save
    fireEvent.click(screen.getByTestId("dap-bp-edit-2"));
    fireEvent.change(screen.getByTestId("dap-bp-cond-input-2"), { target: { value: "x > 10" } });
    fireEvent.change(screen.getByTestId("dap-bp-hit-input-2"), { target: { value: ">=2" } });
    fireEvent.change(screen.getByTestId("dap-bp-log-input-2"), { target: { value: "val={x}" } });
    fireEvent.click(screen.getByTestId("dap-bp-save-2"));
    expect(updateBreakpointConfig).toHaveBeenCalledWith(
      "/workspace/demo/main.py",
      2,
      expect.objectContaining({ condition: "x > 10", hitCondition: ">=2", logMessage: "val={x}" })
    );

    // Remove single breakpoint & clear all breakpoints
    fireEvent.click(screen.getByLabelText("Remove breakpoint main.py:2"));
    expect(removeBreakpoint).toHaveBeenCalledWith("/workspace/demo/main.py", 2);
    fireEvent.click(screen.getByTitle(/Remove all breakpoints/i));
    expect(clearAllBreakpoints).toHaveBeenCalledTimes(1);
  });
});
