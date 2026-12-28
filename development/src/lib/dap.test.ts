import { buildRunInTerminalCommand, stripWindowsVerbatimPrefix, useDapStore } from "@/store/dapStore";
import { describe, expect, it } from "vitest";
import {
  dapControl,
  dapDisassemble,
  dapEvaluate,
  dapGetState,
  dapGetVariables,
  dapInitLaunchJson,
  dapInstallAdapter,
  dapListAdapters,
  dapLoadLaunchConfigs,
  dapReadMemory,
  dapSetExceptionBreakpoints,
  dapSetVariable,
  dapStartSession,
  detectDapLanguage,
  findMatchingLaunchConfig,
  isSupportedDapLanguage,
  listenDapEvents,
  parseExecutableLines,
  type DapFrontendEvent,
} from "@/lib/dap";

const flushMicrotasks = () => new Promise<void>((r) => setTimeout(r, 10));

describe("Buz IDE DAP Engine (dap.ts)", () => {
  it("detects DAP language IDs accurately from file extensions", () => {
    expect(detectDapLanguage("src/main.py")).toBe("python");
    expect(detectDapLanguage("src/lib.rs")).toBe("rust");
    expect(detectDapLanguage("main.cpp")).toBe("cpp");
    expect(detectDapLanguage("app.ts")).toBe("typescript");
  });

  it("skips comments and blank lines when extracting executable lines", () => {
    const code = [
      "# comment",
      "",
      "def compute(a, b):",
      "    total = a + b",
      "    return total",
      "",
      "res = compute(3, 4)",
    ].join("\n");
    const lines = parseExecutableLines(code);
    expect(lines.map((l) => l.lineNumber)).toEqual([3, 4, 5, 7]);
    expect(lines[1].enclosingFn).toBe("compute");
    expect(lines[3].enclosingFn).toBe("<module>");
  });

  it("stops at breakpoints, steps through code, tracks locals, captures stdout, and evaluates watch expressions", async () => {
    const code = [
      "x = 10",
      "y = 25",
      "total = x + y",
      'print(f"Sum is {total}")',
    ].join("\n");

    const events: DapFrontendEvent[] = [];
    const unlisten = await listenDapEvents((ev) => events.push(ev));

    try {
      const started = await dapStartSession({
        program: "/demo/src/main.py",
        language: "python",
        breakpoints: [{ path: "/demo/src/main.py", breakpoints: [{ line: 3 }] }],
        sourceContent: code,
      });
      await flushMicrotasks();

      expect(started.sessionId).toBeTruthy();
      expect(events.some((e) => e.event === "stopped" && e.body.reason === "breakpoint")).toBe(true);

      const snap1 = await dapGetState(started.sessionId);
      expect(snap1.frames[0].line).toBe(3);
      const locals1 = snap1.scopes[0].variables;
      expect(locals1.find((v) => v.name === "x")?.value).toBe("10");
      expect(locals1.find((v) => v.name === "y")?.value).toBe("25");

      const eval1 = await dapEvaluate(started.sessionId, "x + y", 1, "watch");
      expect(eval1.result).toBe("35");

      const hoverX = await dapEvaluate(started.sessionId, "x", 1, "hover");
      expect(hoverX.result).toBe("10");
      expect(hoverX.varType).toBe("int");

      await dapControl(started.sessionId, "next");
      const snap2 = await dapGetState(started.sessionId);
      expect(snap2.frames[0].line).toBe(4);
      expect(snap2.scopes[0].variables.find((v) => v.name === "total")?.value).toBe("35");

      await dapControl(started.sessionId, "continue");
      expect(events.some((e) => e.event === "output" && String(e.body.output).includes("Sum is 35"))).toBe(true);
      expect(events.some((e) => e.event === "terminated")).toBe(true);
    } finally {
      unlisten();
    }
  });

  it("supports Conditional Breakpoints, Logpoints, and Expandable Nested Objects/Lists", async () => {
    const code = [
      'user = {"name": "Omar", "level": 99}',
      "scores = [10, 20, 30]",
      "x = 3",
      "y = 12",
      "done = y + x",
    ].join("\n");

    const events: DapFrontendEvent[] = [];
    const unlisten = await listenDapEvents((ev) => events.push(ev));

    try {
      const started = await dapStartSession({
        program: "/demo/src/app.py",
        language: "python",
        breakpoints: [
          {
            path: "/demo/src/app.py",
            breakpoints: [
              { line: 4, condition: "x > 10" },
              { line: 3, logMessage: "Scores count={len(scores)}" },
              { line: 5, condition: "y == 12" },
            ],
          },
        ],
        sourceContent: code,
      });
      await flushMicrotasks();

      expect(
        events.some((e) => e.event === "output" && String(e.body.output).includes("[Logpoint L3] Scores count=3"))
      ).toBe(true);

      const snap = await dapGetState(started.sessionId);
      expect(snap.frames[0].line).toBe(5);

      const userVar = snap.scopes[0].variables.find((v) => v.name === "user");
      expect(userVar).toBeTruthy();
      expect(userVar!.variablesReference).toBeGreaterThan(0);

      const userChildren = await dapGetVariables(started.sessionId, userVar!.variablesReference);
      expect(userChildren.find((c) => c.name === "name")?.value).toBe('"Omar"');
      expect(userChildren.find((c) => c.name === "level")?.value).toBe("99");

      const scoresVar = snap.scopes[0].variables.find((v) => v.name === "scores");
      expect(scoresVar!.variablesReference).toBeGreaterThan(0);
      const scoreChildren = await dapGetVariables(started.sessionId, scoresVar!.variablesReference);
      expect(scoreChildren.map((c) => c.value)).toEqual(["10", "20", "30"]);
    } finally {
      unlisten();
    }
  });

  it("pauses on runtime exceptions (ZeroDivisionError & raise) when Exception Breakpoints are active", async () => {
    const code = [
      "a = 42",
      "b = 0",
      "ratio = a / b",
      'print("unreachable")',
    ].join("\n");

    const events: DapFrontendEvent[] = [];
    const unlisten = await listenDapEvents((ev) => events.push(ev));

    try {
      const started = await dapStartSession({
        program: "/demo/src/crash.py",
        language: "python",
        breakpoints: [],
        exceptionFilters: ["uncaught"],
        sourceContent: code,
      });
      await flushMicrotasks();

      // Update filters live and continue to hit division by zero on line 3
      await dapSetExceptionBreakpoints(started.sessionId, ["raised", "uncaught"]);
      await dapControl(started.sessionId, "continue");

      const exStop = events.find(
        (e) => e.event === "stopped" && e.body.reason === "exception"
      );
      expect(exStop).toBeTruthy();
      expect(String(exStop!.body.description)).toContain("ZeroDivisionError");

      const snap = await dapGetState(started.sessionId);
      expect(snap.frames[0].line).toBe(3);
      expect(snap.scopes[0].variables.find((v) => v.name === "a")?.value).toBe("42");
      expect(snap.scopes[0].variables.find((v) => v.name === "b")?.value).toBe("0");
    } finally {
      unlisten();
    }
  });

  it("loads and initializes .buz/launch.json configurations and supports 1-click debugpy installation", async () => {
    const initial = await dapLoadLaunchConfigs();
    expect(initial.configurations.length).toBeGreaterThanOrEqual(2);
    expect(initial.configurations[0].console).toBe("integratedTerminal");

    const created = await dapInitLaunchJson();
    expect(created.exists).toBe(true);
    expect(created.path).toContain("launch.json");

    const installRes = await dapInstallAdapter("debugpy");
    expect(installRes.success).toBe(true);
    expect(installRes.adapters.find((a) => a.id === "debugpy")?.available).toBe(true);
  });

  it("lists available and installable adapters", async () => {
    const adapters = await dapListAdapters();
    expect(adapters.length).toBeGreaterThanOrEqual(2);
    expect(adapters.some((a) => a.languages.includes("python"))).toBe(true);
  });

  it("supports live Set Variable mutation, multi-thread snapshots, and Node.js/TypeScript adapters", async () => {
    const code = [
      "count = 10",
      "doubled = count * 2",
      'print(doubled)',
    ].join("\n");

    const started = await dapStartSession({
      program: "/demo/src/counter.py",
      language: "python",
      breakpoints: [{ path: "/demo/src/counter.py", breakpoints: [{ line: 2 }] }],
      sourceContent: code,
    });
    await flushMicrotasks();

    const snap1 = await dapGetState(started.sessionId);
    expect(snap1.threads.length).toBeGreaterThanOrEqual(1);
    expect(snap1.threads[0].name).toBe("MainThread");
    expect(snap1.scopes[0].variables.find((v) => v.name === "count")?.value).toBe("10");

    // Mutate count live from 10 -> 50
    const mutated = await dapSetVariable(started.sessionId, 1, "count", "50");
    expect(mutated.result).toBe("50");

    const snap2 = await dapGetState(started.sessionId);
    expect(snap2.scopes[0].variables.find((v) => v.name === "count")?.value).toBe("50");

    // Step over line 2 -> doubled should now be 100!
    await dapControl(started.sessionId, "next");
    const snap3 = await dapGetState(started.sessionId);
    expect(snap3.scopes[0].variables.find((v) => v.name === "doubled")?.value).toBe("100");

    // Verify Node.js / TypeScript launch config & adapter discovery
    const cfgs = await dapLoadLaunchConfigs();
    expect(cfgs.configurations.some((c) => c.type === "node")).toBe(true);
    const adapters = await dapListAdapters();
    expect(adapters.some((a) => a.id === "js-debug" && a.languages.includes("typescript"))).toBe(true);
  });

  it("supports Phase 4 features: preLaunchTask, Attach config, Hit Count breakpoints, Disassembly & Hex Memory", async () => {
    const code = [
      "a = 10",
      "b = 20",
      "c = a + b",
      'print(c)',
    ].join("\n");

    const events: DapFrontendEvent[] = [];
    const unlisten = await listenDapEvents((ev) => events.push(ev));

    try {
      const cfgs = await dapLoadLaunchConfigs();
      const attachCfg = cfgs.configurations.find((c) => c.request === "attach");
      expect(attachCfg).toBeTruthy();
      expect(attachCfg!.port).toBe(5678);

      const started = await dapStartSession({
        program: "/demo/src/phase4.py",
        language: "python",
        breakpoints: [
          {
            path: "/demo/src/phase4.py",
            breakpoints: [
              // Hit count 2 on line 2 -> won't stop on 1st pass
              { line: 2, hitCondition: "2" },
              // Hit count 1 on line 3 -> WILL stop on line 3
              { line: 3, hitCondition: "1" },
            ],
          },
        ],
        launchConfig: {
          ...cfgs.configurations[0],
          preLaunchTask: "echo building-demo",
        },
        sourceContent: code,
      });
      await flushMicrotasks();

      expect(
        events.some((e) => e.event === "output" && String(e.body.output).includes("[preLaunchTask]"))
      ).toBe(true);

      const snap = await dapGetState(started.sessionId);
      expect(snap.frames[0].line).toBe(3);

      const disasm = await dapDisassemble(started.sessionId);
      expect(disasm.length).toBeGreaterThan(0);
      expect(disasm[0].address).toMatch(/^0x/);

      const mem = await dapReadMemory(started.sessionId);
      expect(mem.hexRows.length).toBeGreaterThan(0);
      expect(mem.asciiRows.join("")).toContain("a=10");
    } finally {
      unlisten();
    }
  });

  it("detects non-DAP languages like Ruby accurately and rejects them immediately", async () => {
    expect(detectDapLanguage("D:\\test code\\app.rb")).toBe("ruby");
    expect(isSupportedDapLanguage("ruby")).toBe(false);
    expect(isSupportedDapLanguage("java")).toBe(true);
    expect(isSupportedDapLanguage("python")).toBe(true);

    await useDapStore.getState().loadLaunchConfigs();
    const configs = useDapStore.getState().launchConfigs;
    expect(findMatchingLaunchConfig(configs, "ruby")).toBeNull();
    expect(findMatchingLaunchConfig(configs, "java")?.type).toBe("java");
    expect(findMatchingLaunchConfig(configs, "typescript")?.type).toBe("node");
    expect(findMatchingLaunchConfig(configs, "rust")?.type).toBe("cpp");

    await useDapStore.getState().startDebugging({
      programPath: "D:\\test code\\app.rb",
      sourceContent: "puts 'hello'",
    });
    expect(useDapStore.getState().status).toBe("idle");
    expect(useDapStore.getState().lastError).toContain("app.rb");
  });

  it("supports Java DAP stepping with typed variables and System.out.println", async () => {
    const javaSource = [
      "public class StudentGrade {",
      "  public static void main(String[] args) {",
      "    int score = 95;",
      "    int bonus = 5;",
      "    int total = score + bonus;",
      "    System.out.println(total);",
      "  }",
      "}",
    ].join("\n");

    const filePath = "D:\\test code\\StudentGrade.java";
    const startRes = await dapStartSession({
      program: filePath,
      language: "java",
      sourceContent: javaSource,
      breakpoints: [{ path: filePath, breakpoints: [{ line: 6 }] }],
    });
    expect(startRes.sessionId).toBeTruthy();

    const state = await dapGetState(startRes.sessionId);
    const locals = state.scopes.find((sc) => sc.name === "Locals")?.variables ?? [];
    expect(locals.find((v) => v.name === "score")?.value).toBe("95");
    expect(locals.find((v) => v.name === "total")?.value).toBe("100");
    await dapControl(startRes.sessionId, "stop");
  });

  it("formats Windows runInTerminal commands for PowerShell 5.1 without && or verbatim prefix", () => {
    expect(stripWindowsVerbatimPrefix("\\\\?\\D:\\test code")).toBe("D:\\test code");
    const cmd = buildRunInTerminalCommand("\\\\?\\D:\\test code", [
      "C:\\Users\\dev\\.buz-ide\\toolchains\\python\\python.exe",
      "launcher",
      "--",
      "D:\\test code\\app.py",
    ]);
    expect(cmd).not.toContain("&&");
    expect(cmd).not.toContain("\\\\?\\");
    expect(cmd).toContain("Set-Location -LiteralPath 'D:\\test code'; & 'C:\\Users\\dev\\.buz-ide\\toolchains\\python\\python.exe'");
  });
});
