// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  checkForAppUpdate,
  compareSemver,
  formatUpdateBytes,
  getLaunchTarget,
  installAppUpdate,
  onUpdateProgress,
  type UpdateProgressEvent,
} from "./updater";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedListen = vi.mocked(listen);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

describe("updater helpers", () => {
  it("compares semantic versions accurately", () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("v0.1.0", "0.1.0")).toBe(0);
    expect(compareSemver("0.1.9", "0.2.0")).toBe(-1);
    expect(compareSemver("1.0.0", "0.9.9")).toBe(1);
  });

  it("formats update download byte sizes cleanly", () => {
    expect(formatUpdateBytes(0)).toBe("0 B");
    expect(formatUpdateBytes(512)).toBe("512 B");
    expect(formatUpdateBytes(2048)).toBe("2.0 KB");
    expect(formatUpdateBytes(15 * 1024 * 1024)).toBe("15.0 MB");
  });
});

describe("updater IPC & browser fallbacks", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedListen.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("returns safe defaults in non-Tauri browser runtime", async () => {
    expect(await getLaunchTarget()).toBeNull();
    expect(await checkForAppUpdate()).toEqual({
      available: false,
      current_version: "0.1.0",
      version: null,
      notes: null,
      pub_date: null,
    });
    await expect(installAppUpdate()).resolves.toBeUndefined();

    const unlisten = await onUpdateProgress(() => {});
    expect(() => unlisten()).not.toThrow();
    expect(mockedInvoke).not.toHaveBeenCalled();
    expect(mockedListen).not.toHaveBeenCalled();
  });

  it("invokes updater IPC commands and listens for progress in Tauri runtime", async () => {
    setTauri(true);
    mockedInvoke
      .mockResolvedValueOnce({ kind: "folder", path: "D:\\proj" })
      .mockRejectedValueOnce(new Error("launch fail"))
      .mockResolvedValueOnce({
        available: true,
        current_version: "0.1.0",
        version: "0.2.0",
        notes: "Fixes",
        pub_date: "2026-12-01",
      })
      .mockResolvedValueOnce(undefined);

    const unlistenSpy = vi.fn();
    mockedListen.mockImplementationOnce(async (_event, handler) => {
      handler({
        event: "updater://progress",
        id: 1,
        payload: { stage: "downloading", downloaded: 1024, total: 4096, percent: 25 },
      });
      return unlistenSpy;
    });

    expect(await getLaunchTarget()).toEqual({ kind: "folder", path: "D:\\proj" });
    expect(await getLaunchTarget()).toBeNull();

    const update = await checkForAppUpdate();
    expect(update.available).toBe(true);
    expect(update.version).toBe("0.2.0");
    expect(mockedInvoke).toHaveBeenCalledWith("updater_check");

    await installAppUpdate();
    expect(mockedInvoke).toHaveBeenCalledWith("updater_install");

    const received: UpdateProgressEvent[] = [];
    const unlisten = await onUpdateProgress((p) => received.push(p));
    expect(mockedListen).toHaveBeenCalledWith("updater://progress", expect.any(Function));
    expect(received).toEqual([
      { stage: "downloading", downloaded: 1024, total: 4096, percent: 25 },
    ]);
    unlisten();
    expect(unlistenSpy).toHaveBeenCalledOnce();
  });
});
