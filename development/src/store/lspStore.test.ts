import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LspDiagnostic, LspServerStatus } from "@/lib/lsp";

const { lspShutdownAllMock } = vi.hoisted(() => ({
  lspShutdownAllMock: vi.fn(),
}));

vi.mock("@/lib/lsp", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lsp")>("@/lib/lsp");
  return {
    ...actual,
    lspShutdownAll: lspShutdownAllMock,
  };
});

import { useLspStore } from "@/store/lspStore";

const sampleDiag: LspDiagnostic = {
  startLine: 10,
  startCharacter: 4,
  endLine: 10,
  endCharacter: 12,
  severity: "error",
  message: "Undefined identifier foo",
  source: "pyright",
};

describe("lspStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useLspStore.setState({ diagnosticsByPath: {}, statusByLanguage: {} });
  });

  it("stores and retrieves diagnostics using normalized paths", () => {
    const store = useLspStore.getState();
    store.setDiagnostics("C:\\Proj\\src\\Main.java", [sampleDiag]);

    expect(store.getDiagnosticsForPath("C:/Proj/src/Main.java")).toEqual([sampleDiag]);
    expect(store.getDiagnosticsForPath("c:\\proj\\src\\main.java")).toEqual([sampleDiag]);
    expect(store.getDiagnosticsForPath(null)).toEqual([]);
    expect(store.getDiagnosticsForPath("/untracked/file.py")).toEqual([]);
  });

  it("clears diagnostics for an existing path and no-ops for missing paths", () => {
    const store = useLspStore.getState();
    store.setDiagnostics("/proj/app.ts", [sampleDiag]);
    const beforeMissing = useLspStore.getState().diagnosticsByPath;

    store.clearDiagnostics("/proj/does-not-exist.ts");
    expect(useLspStore.getState().diagnosticsByPath).toBe(beforeMissing);

    store.clearDiagnostics("/proj/app.ts");
    expect(useLspStore.getState().getDiagnosticsForPath("/proj/app.ts")).toEqual([]);
  });

  it("tracks server status per language", () => {
    const status: LspServerStatus = {
      languageId: "python",
      serverKey: "pyright",
      serverName: "pyright",
      status: "running",
    };
    useLspStore.getState().setServerStatus(status);
    expect(useLspStore.getState().statusByLanguage.python).toEqual(status);
  });

  it("resetAll clears state and calls lspShutdownAll, swallowing shutdown errors", async () => {
    lspShutdownAllMock.mockResolvedValueOnce(undefined);
    useLspStore.getState().setDiagnostics("/proj/a.py", [sampleDiag]);
    useLspStore.getState().setServerStatus({
      languageId: "python",
      serverKey: "pyright",
      serverName: "pyright",
      status: "running",
    });

    await useLspStore.getState().resetAll();
    expect(lspShutdownAllMock).toHaveBeenCalledTimes(1);
    expect(useLspStore.getState().diagnosticsByPath).toEqual({});
    expect(useLspStore.getState().statusByLanguage).toEqual({});

    lspShutdownAllMock.mockRejectedValueOnce(new Error("no server"));
    await expect(useLspStore.getState().resetAll()).resolves.toBeUndefined();
  });
});
