import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, listenMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
  isTauriMock: vi.fn(() => false),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: listenMock }));
vi.mock("@/lib/config", () => ({ isTauriRuntime: isTauriMock }));

import {
  listenPtyOutput,
  ptyKill,
  ptyResize,
  ptySetActive,
  ptySpawn,
  ptyWrite,
  runTarget,
  stopRun,
} from "@/lib/terminal";

describe("terminal IPC wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauriMock.mockReturnValue(false);
  });

  it("returns safe browser-preview fallbacks when not in Tauri runtime", async () => {
    expect(await ptySpawn("/proj", 80, 24)).toBe("term-1");
    expect(await ptySpawn("/proj", 80, 24, "term-2")).toBe("term-2");
    await ptyWrite("ls\r");
    await ptyResize(100, 30);
    await ptyKill("term-1");
    await ptySetActive("term-1");
    expect(await runTarget("file", "/proj/a.py")).toBe("[preview] run (file): /proj/a.py");
    expect(await runTarget("project", null)).toBe("[preview] run (project): project");
    await stopRun();

    const unlisten = await listenPtyOutput(vi.fn());
    expect(typeof unlisten).toBe("function");
    unlisten();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("invokes Tauri PTY commands and normalizes string & object PTY output events", async () => {
    isTauriMock.mockReturnValue(true);

    invokeMock.mockResolvedValueOnce("term-9");
    expect(await ptySpawn("/proj", 120, 40, "term-9")).toBe("term-9");
    expect(invokeMock).toHaveBeenCalledWith("pty_spawn", {
      sessionId: "term-9",
      cwd: "/proj",
      cols: 120,
      rows: 40,
    });

    await ptyWrite("echo hi\r", "term-9");
    expect(invokeMock).toHaveBeenCalledWith("pty_write", { data: "echo hi\r", sessionId: "term-9" });

    await ptyResize(90, 25);
    expect(invokeMock).toHaveBeenCalledWith("pty_resize", { cols: 90, rows: 25, sessionId: null });

    await ptyKill();
    expect(invokeMock).toHaveBeenCalledWith("pty_kill", { sessionId: null });

    await ptySetActive("term-9");
    expect(invokeMock).toHaveBeenCalledWith("pty_set_active", { sessionId: "term-9" });

    invokeMock.mockResolvedValueOnce("ok");
    expect(await runTarget("file", "/proj/main.c")).toBe("ok");

    await stopRun();
    expect(invokeMock).toHaveBeenCalledWith("stop_run");

    const received: Array<{ sessionId: string; data: string }> = [];
    listenMock.mockImplementationOnce(async (_evt: string, cb: (e: { payload: unknown }) => void) => {
      cb({ payload: "raw string" });
      cb({ payload: { sessionId: "term-2", data: "obj data" } });
      cb({ payload: { sessionId: "", data: "fallback id" } });
      return () => {};
    });

    await listenPtyOutput((p) => received.push(p));
    expect(received).toEqual([
      { sessionId: "term-1", data: "raw string" },
      { sessionId: "term-2", data: "obj data" },
      { sessionId: "term-1", data: "fallback id" },
    ]);
  });
});
