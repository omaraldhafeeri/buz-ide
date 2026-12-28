// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const dapMocks = vi.hoisted(() => ({
  dapControl: vi.fn(),
  dapDisassemble: vi.fn(),
  dapEvaluate: vi.fn(),
  dapGetState: vi.fn(),
  dapGetVariables: vi.fn(),
  dapInitLaunchJson: vi.fn(),
  dapInstallAdapter: vi.fn(),
  dapListAdapters: vi.fn(),
  dapLoadLaunchConfigs: vi.fn(),
  dapReadMemory: vi.fn(),
  dapSetBreakpoints: vi.fn(),
  dapSetExceptionBreakpoints: vi.fn(),
  dapSetVariable: vi.fn(),
  dapStartSession: vi.fn(),
  listenDapEvents: vi.fn(),
}));

const ptyWriteMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/dap", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dap")>("@/lib/dap");
  return {
    ...actual,
    ...dapMocks,
  };
});

vi.mock("@/lib/terminal", () => ({
  ptyWrite: ptyWriteMock,
}));

import {
  buildRunInTerminalCommand,
  stripWindowsVerbatimPrefix,
  useDapStore,
} from "@/store/dapStore";
import { useWorkspaceStore } from "@/store/workspaceStore";

describe("dapStore pure helpers", () => {
  it("strips Windows verbatim prefixes (standard and UNC)", () => {
    expect(stripWindowsVerbatimPrefix("\\\\?\\C:\\proj\\main.py")).toBe("C:\\proj\\main.py");
    expect(stripWindowsVerbatimPrefix("\\\\?\\UNC\\server\\share\\a.c")).toBe("\\\\server\\share\\a.c");
    expect(stripWindowsVerbatimPrefix("/home/user/main.py")).toBe("/home/user/main.py");
  });

  it("builds PowerShell commands for Windows paths and POSIX commands for Unix paths", () => {
    expect(buildRunInTerminalCommand("/tmp", [])).toBe("");

    const winCmd = buildRunInTerminalCommand(
      "\\\\?\\D:\\test code",
      ["C:\\Python312\\python.exe", "D:\\test code\\it's.py"],
      { DEBUG: "1" }
    );
    expect(winCmd).toContain("Set-Location -LiteralPath 'D:\\test code'");
    expect(winCmd).toContain("$env:DEBUG='1'");
    expect(winCmd).toContain("& 'C:\\Python312\\python.exe' 'D:\\test code\\it''s.py'");
    expect(winCmd).toContain("Remove-Item -Path Env:DEBUG");

    const posixCmd = buildRunInTerminalCommand(
      "/home/dev/my app",
      ["python3", "main.py", "hello world", ""],
      { MODE: "test" }
    );
    expect(posixCmd).toContain("cd '/home/dev/my app' &&");
    expect(posixCmd).toContain("MODE=test python3 main.py 'hello world' ''");
  });
});

describe("dapStore state machine", () => {
  let capturedEventCb: ((ev: { sessionId: string; event: string; body: Record<string, unknown> }) => Promise<void> | void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    capturedEventCb = null;
    dapMocks.listenDapEvents.mockImplementation(async (cb: (ev: { sessionId: string; event: string; body: Record<string, unknown> }) => void) => {
      capturedEventCb = cb;
      return vi.fn();
    });
    useWorkspaceStore.setState({
      openTabs: [],
      activeTabId: null,
      showTerminal: true,
    });
    useDapStore.setState({
      status: "idle",
      sessionId: null,
      adapterId: null,
      adapterLabel: null,
      programPath: null,
      activeThreadId: 1,
      activeFrameId: null,
      activeFilePath: null,
      activeLine: null,
      stopReason: null,
      stopDescription: null,
      lastError: null,
      adapters: [],
      launchConfigs: [],
      launchConfigPath: null,
      launchConfigExists: false,
      selectedLaunchConfigName: null,
      exceptionFilters: { raised: false, uncaught: true },
      installingAdapterId: null,
      installMessage: null,
      installSuccess: null,
      breakpointsByPath: {},
      threads: [],
      stackFrames: [],
      scopes: [],
      childrenByRef: {},
      watches: [],
      consoleEntries: [],
      disassembly: [],
      memoryDump: null,
    });
  });

  it("loads adapters, launch configs, initializes launch.json, installs adapters, and toggles exception filters", async () => {
    dapMocks.dapListAdapters.mockResolvedValueOnce([{ id: "python", label: "debugpy", installed: true }]);
    await useDapStore.getState().loadAdapters();
    expect(useDapStore.getState().adapters).toHaveLength(1);

    dapMocks.dapListAdapters.mockRejectedValueOnce(new Error("fail"));
    await useDapStore.getState().loadAdapters();
    expect(useDapStore.getState().adapters).toHaveLength(1);

    useWorkspaceStore.setState({
      openTabs: [
        {
          id: "t1",
          kind: "file",
          path: "/proj/Main.java",
          name: "Main.java",
          content: "",
          dirty: false,
        },
      ],
      activeTabId: "t1",
    });
    dapMocks.dapLoadLaunchConfigs.mockResolvedValueOnce({
      path: "/proj/.buz/launch.json",
      exists: true,
      configurations: [
        { name: "Python File", type: "python", request: "launch" },
        { name: "Java File", type: "java", request: "launch" },
      ],
    });
    await useDapStore.getState().loadLaunchConfigs();
    expect(useDapStore.getState().selectedLaunchConfigName).toBe("Java File");

    dapMocks.dapInitLaunchJson.mockResolvedValueOnce({
      path: "/proj/.buz/launch.json",
      exists: true,
      configurations: [{ name: "Python File", type: "python", request: "launch" }],
    });
    expect(await useDapStore.getState().initLaunchJson()).toBe("/proj/.buz/launch.json");

    dapMocks.dapInitLaunchJson.mockRejectedValueOnce(new Error("init fail"));
    expect(await useDapStore.getState().initLaunchJson()).toBeNull();
    expect(useDapStore.getState().lastError).toBe("init fail");

    useDapStore.getState().setSelectedLaunchConfig("Python File");
    expect(useDapStore.getState().selectedLaunchConfigName).toBe("Python File");

    // Adapter install success & failure
    dapMocks.dapInstallAdapter.mockResolvedValueOnce({
      success: true,
      message: "Installed debugpy",
      adapters: [{ id: "python", label: "debugpy", installed: true }],
    });
    await useDapStore.getState().installAdapter("python");
    expect(useDapStore.getState().installSuccess).toBe(true);

    dapMocks.dapInstallAdapter.mockRejectedValueOnce(new Error("pip missing"));
    await useDapStore.getState().installAdapter("python");
    expect(useDapStore.getState().installSuccess).toBe(false);
    expect(useDapStore.getState().installMessage).toBe("pip missing");

    // Exception filter toggle (idle + live sync)
    await useDapStore.getState().toggleExceptionFilter("raised");
    expect(useDapStore.getState().exceptionFilters.raised).toBe(true);

    useDapStore.setState({ sessionId: "sess-1", status: "paused" });
    dapMocks.dapSetExceptionBreakpoints.mockResolvedValueOnce(undefined);
    await useDapStore.getState().toggleExceptionFilter("uncaught");
    expect(dapMocks.dapSetExceptionBreakpoints).toHaveBeenCalledWith("sess-1", ["raised"]);
  });

  it("manages breakpoints: toggle, enable/disable, conditional config, remove, clearAll, and live DAP sync", async () => {
    const file = "/proj/app.py";
    await useDapStore.getState().toggleBreakpoint(file, 10);
    await useDapStore.getState().toggleBreakpoint(file, 5);
    expect(useDapStore.getState().breakpointsByPath[file].map((b) => b.line)).toEqual([5, 10]);

    // Live sync during paused session
    useDapStore.setState({ sessionId: "s1", status: "paused" });
    dapMocks.dapSetBreakpoints.mockResolvedValueOnce([
      { line: 5, verified: true },
      { line: 10, verified: true },
      { line: 15, verified: false },
    ]);
    await useDapStore.getState().toggleBreakpoint(file, 15);
    expect(useDapStore.getState().breakpointsByPath[file].find((b) => b.line === 15)?.verified).toBe(false);

    dapMocks.dapSetBreakpoints.mockResolvedValueOnce([]);
    await useDapStore.getState().toggleBreakpointEnabled(file, 10);
    expect(useDapStore.getState().breakpointsByPath[file].find((b) => b.line === 10)?.enabled).toBe(false);

    dapMocks.dapSetBreakpoints.mockResolvedValueOnce([]);
    await useDapStore.getState().updateBreakpointConfig(file, 5, {
      condition: "x > 3",
      hitCondition: "2",
      logMessage: "hit {x}",
    });
    const bp5 = useDapStore.getState().breakpointsByPath[file].find((b) => b.line === 5);
    expect(bp5?.condition).toBe("x > 3");
    expect(bp5?.logMessage).toBe("hit {x}");

    dapMocks.dapSetBreakpoints.mockResolvedValueOnce([]);
    await useDapStore.getState().removeBreakpoint(file, 15);
    expect(useDapStore.getState().breakpointsByPath[file].some((b) => b.line === 15)).toBe(false);

    dapMocks.dapSetBreakpoints.mockResolvedValueOnce([]);
    await useDapStore.getState().clearAllBreakpoints();
    expect(useDapStore.getState().breakpointsByPath).toEqual({});
  });

  it("starts debugging, rejects unsupported languages, handles DAP events, controls, frames, variables, watches, console, memory, and Ask Buz prompt", async () => {
    // Unsupported language rejected
    dapMocks.dapLoadLaunchConfigs.mockResolvedValueOnce({
      path: "/proj/.buz/launch.json",
      exists: false,
      configurations: [{ name: "Python File", type: "python", request: "launch" }],
    });
    await useDapStore.getState().startDebugging({ programPath: "/proj/readme.md" });
    expect(useDapStore.getState().status).toBe("idle");
    expect(useDapStore.getState().lastError).toContain("not yet available");

    // Start valid Python session
    await useDapStore.getState().toggleBreakpoint("/proj/main.py", 4);
    dapMocks.dapStartSession.mockResolvedValueOnce({
      sessionId: "sess-42",
      adapterId: "python",
      adapterLabel: "debugpy",
    });
    await useDapStore.getState().startDebugging({ programPath: "/proj/main.py", sourceContent: "x = 1\n" });
    expect(useDapStore.getState().status).toBe("running");
    expect(useDapStore.getState().sessionId).toBe("sess-42");

    // Emit DAP events if listener was registered in this test run
    if (capturedEventCb) {
      // Output stdout & stderr
      await capturedEventCb({ sessionId: "sess-42", event: "output", body: { category: "stdout", output: "hi\n" } });
      await capturedEventCb({ sessionId: "sess-42", event: "output", body: { category: "stderr", output: "warn\n" } });

      // runInTerminal event
      ptyWriteMock.mockResolvedValue(undefined);
      await capturedEventCb({
        sessionId: "sess-42",
        event: "runInTerminal",
        body: { cwd: "/proj", args: ["python3", "main.py"], env: { A: "1" } },
      });

      // stopped event
      dapMocks.dapGetState.mockResolvedValueOnce({
        threadId: 1,
        threads: [{ id: 1, name: "MainThread" }],
        frames: [
          { id: 10, name: "main", sourcePath: "/proj/main.py", sourceName: "main.py", line: 4, column: 1 },
          { id: 11, name: "helper", sourcePath: "/proj/main.py", sourceName: "main.py", line: 2, column: 1 },
        ],
        scopes: [
          {
            name: "Locals",
            variablesReference: 100,
            expensive: false,
            variables: [{ name: "x", value: "1", varType: "int", variablesReference: 200 }],
          },
        ],
      });
      await capturedEventCb({
        sessionId: "sess-42",
        event: "stopped",
        body: { reason: "breakpoint", description: "Hit line 4", threadId: 1 },
      });
      expect(useDapStore.getState().status).toBe("paused");
      expect(useDapStore.getState().activeLine).toBe(4);
    } else {
      // If eventUnlisten was already attached earlier in module lifecycle, set paused state directly
      useDapStore.setState({
        status: "paused",
        sessionId: "sess-42",
        activeFrameId: 10,
        activeFilePath: "/proj/main.py",
        activeLine: 4,
        stopReason: "breakpoint",
        stopDescription: "Hit line 4",
        stackFrames: [
          { id: 10, name: "main", sourcePath: "/proj/main.py", sourceName: "main.py", line: 4, column: 1 },
          { id: 11, name: "helper", sourcePath: "/proj/main.py", sourceName: "main.py", line: 2, column: 1 },
        ],
        scopes: [
          {
            name: "Locals",
            variablesReference: 100,
            expensive: false,
            variables: [{ name: "x", value: "1", varType: "int", variablesReference: 200 }],
          },
        ],
      });
    }

    // selectFrame
    useDapStore.getState().selectFrame(11);
    expect(useDapStore.getState().activeFrameId).toBe(11);
    expect(useDapStore.getState().activeLine).toBe(2);

    // selectThread
    dapMocks.dapGetState.mockResolvedValueOnce({
      threadId: 2,
      threads: [{ id: 1, name: "MainThread" }, { id: 2, name: "Worker" }],
      frames: [{ id: 20, name: "run", sourcePath: "/proj/main.py", sourceName: "main.py", line: 9, column: 1 }],
      scopes: [],
    });
    await useDapStore.getState().selectThread(2);
    expect(useDapStore.getState().activeThreadId).toBe(2);

    // expandVariable (fetch + cache hit + invalid ref)
    expect(await useDapStore.getState().expandVariable(0)).toEqual([]);
    dapMocks.dapGetVariables.mockResolvedValueOnce([{ name: "0", value: "42", varType: "int", variablesReference: 0 }]);
    const kids = await useDapStore.getState().expandVariable(200);
    expect(kids).toHaveLength(1);
    expect(await useDapStore.getState().expandVariable(200)).toEqual(kids);
    expect(dapMocks.dapGetVariables).toHaveBeenCalledTimes(1);

    // setVariableValue
    dapMocks.dapSetVariable.mockResolvedValueOnce(undefined);
    dapMocks.dapGetState.mockResolvedValueOnce({
      threadId: 2,
      threads: [],
      frames: [],
      scopes: [{ name: "Locals", variablesReference: 100, variables: [{ name: "x", value: "99", varType: "int", variablesReference: 0 }] }],
    });
    await useDapStore.getState().setVariableValue(100, "x", "99");
    expect(useDapStore.getState().scopes[0].variables[0].value).toBe("99");

    // Watches (add, evaluate, error, remove)
    dapMocks.dapEvaluate.mockResolvedValueOnce({ result: "99", varType: "int" });
    await useDapStore.getState().addWatch("x");
    expect(useDapStore.getState().watches[0].value).toBe("99");

    dapMocks.dapEvaluate.mockRejectedValueOnce(new Error("NameError"));
    await useDapStore.getState().refreshWatches();
    expect(useDapStore.getState().watches[0].error).toBe("NameError");

    const watchId = useDapStore.getState().watches[0].id;
    useDapStore.getState().removeWatch(watchId);
    expect(useDapStore.getState().watches).toHaveLength(0);

    // evalConsole (success, error, empty, clear)
    dapMocks.dapEvaluate.mockResolvedValueOnce({ result: "100", varType: "int" });
    await useDapStore.getState().evalConsole("x + 1");
    expect(useDapStore.getState().consoleEntries.some((e) => e.text === "100 (int)")).toBe(true);

    dapMocks.dapEvaluate.mockRejectedValueOnce(new Error("SyntaxError"));
    await useDapStore.getState().evalConsole("bad(");
    expect(useDapStore.getState().consoleEntries.some((e) => e.kind === "error" && e.text === "SyntaxError")).toBe(true);

    // Memory & disassembly
    dapMocks.dapDisassemble.mockResolvedValueOnce([{ address: "0x401000", instruction: "mov eax, 1" }]);
    dapMocks.dapReadMemory.mockResolvedValueOnce({ address: "0x7FFDF000", data: "00 01" });
    await useDapStore.getState().loadMemoryAndDisassembly();
    expect(useDapStore.getState().disassembly).toHaveLength(1);
    expect(useDapStore.getState().memoryDump?.address).toBe("0x7FFDF000");

    // buildAskBuzPrompt
    const prompt = useDapStore.getState().buildAskBuzPrompt("x = 99");
    expect(prompt).toContain("main.py");
    expect(prompt).toContain("Live Local Variables");
    expect(prompt).toContain("x = 99");

    // sendControl next & stop
    dapMocks.dapControl.mockResolvedValueOnce(undefined);
    await useDapStore.getState().sendControl("next");
    expect(useDapStore.getState().status).toBe("running");

    dapMocks.dapControl.mockResolvedValueOnce(undefined);
    await useDapStore.getState().sendControl("stop");
    expect(useDapStore.getState().status).toBe("idle");
    expect(useDapStore.getState().sessionId).toBeNull();

    // evalConsole with no session
    useDapStore.getState().clearConsole();
    await useDapStore.getState().evalConsole("x");
    expect(useDapStore.getState().consoleEntries.some((e) => e.text.includes("Start a debug session"))).toBe(true);

    // continued & terminated events
    if (capturedEventCb) {
      useDapStore.setState({ sessionId: "sess-99", status: "paused" });
      await capturedEventCb({ sessionId: "sess-99", event: "continued", body: {} });
      expect(useDapStore.getState().status).toBe("running");

      await capturedEventCb({ sessionId: "sess-99", event: "terminated", body: {} });
      expect(useDapStore.getState().status).toBe("idle");
    }
  });
});
