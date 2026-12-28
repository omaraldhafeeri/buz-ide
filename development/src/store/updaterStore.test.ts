import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdateInfo, UpdateProgressEvent } from "@/lib/updater";

const { checkForAppUpdateMock, installAppUpdateMock, onUpdateProgressMock } = vi.hoisted(() => ({
  checkForAppUpdateMock: vi.fn(),
  installAppUpdateMock: vi.fn(),
  onUpdateProgressMock: vi.fn(),
}));

vi.mock("@/lib/updater", () => ({
  checkForAppUpdate: checkForAppUpdateMock,
  installAppUpdate: installAppUpdateMock,
  onUpdateProgress: onUpdateProgressMock,
}));

import { useUpdaterStore } from "@/store/updaterStore";

const availableUpdate: UpdateInfo = {
  available: true,
  current_version: "0.9.0",
  version: "1.0.0",
  pub_date: "2026-12-27",
  notes: "Bug fixes",
};

const upToDateInfo: UpdateInfo = {
  available: false,
  current_version: "1.0.0",
  version: null,
  pub_date: null,
  notes: null,
};

describe("updaterStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useUpdaterStore.setState({
      status: "idle",
      updateInfo: null,
      progress: null,
      error: null,
      dismissed: false,
    });
  });

  it("checkSilently skips when already checking or downloading", async () => {
    useUpdaterStore.setState({ status: "checking" });
    await useUpdaterStore.getState().checkSilently();
    useUpdaterStore.setState({ status: "downloading" });
    await useUpdaterStore.getState().checkSilently();
    expect(checkForAppUpdateMock).not.toHaveBeenCalled();
  });

  it("checkSilently marks available update and silently ignores errors or no-update", async () => {
    checkForAppUpdateMock.mockResolvedValueOnce(upToDateInfo);
    await useUpdaterStore.getState().checkSilently();
    expect(useUpdaterStore.getState().status).toBe("idle");

    checkForAppUpdateMock.mockRejectedValueOnce(new Error("offline"));
    await useUpdaterStore.getState().checkSilently();
    expect(useUpdaterStore.getState().status).toBe("idle");
    expect(useUpdaterStore.getState().error).toBeNull();

    useUpdaterStore.setState({ dismissed: true });
    checkForAppUpdateMock.mockResolvedValueOnce(availableUpdate);
    await useUpdaterStore.getState().checkSilently();
    expect(useUpdaterStore.getState().status).toBe("available");
    expect(useUpdaterStore.getState().updateInfo?.version).toBe("1.0.0");
    expect(useUpdaterStore.getState().dismissed).toBe(false);
  });

  it("checkManually handles available, up_to_date, and error states", async () => {
    checkForAppUpdateMock.mockResolvedValueOnce(availableUpdate);
    await useUpdaterStore.getState().checkManually();
    expect(useUpdaterStore.getState().status).toBe("available");

    checkForAppUpdateMock.mockResolvedValueOnce(upToDateInfo);
    await useUpdaterStore.getState().checkManually();
    expect(useUpdaterStore.getState().status).toBe("up_to_date");

    checkForAppUpdateMock.mockRejectedValueOnce(new Error("network down"));
    await useUpdaterStore.getState().checkManually();
    expect(useUpdaterStore.getState().status).toBe("error");
    expect(useUpdaterStore.getState().error).toBe("network down");

    checkForAppUpdateMock.mockRejectedValueOnce("raw failure");
    await useUpdaterStore.getState().checkManually();
    expect(useUpdaterStore.getState().error).toBe("raw failure");
  });

  it("installUpdate streams progress events, marks ready, and always unsubscribes", async () => {
    const unlisten = vi.fn();
    let progressCb: ((evt: UpdateProgressEvent) => void) | null = null;
    onUpdateProgressMock.mockImplementationOnce(async (cb: (evt: UpdateProgressEvent) => void) => {
      progressCb = cb;
      return unlisten;
    });
    installAppUpdateMock.mockImplementationOnce(async () => {
      progressCb?.({ stage: "downloading", downloaded: 50, total: 100, percent: 50 });
      expect(useUpdaterStore.getState().status).toBe("downloading");
      expect(useUpdaterStore.getState().progress?.percent).toBe(50);

      progressCb?.({ stage: "ready", downloaded: 100, total: 100, percent: 100 });
      expect(useUpdaterStore.getState().status).toBe("ready");
    });

    await useUpdaterStore.getState().installUpdate();
    expect(useUpdaterStore.getState().status).toBe("ready");
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("installUpdate captures errors, unsubscribes cleanly, and dismiss sets dismissed", async () => {
    const unlisten = vi.fn();
    onUpdateProgressMock.mockResolvedValueOnce(unlisten);
    installAppUpdateMock.mockRejectedValueOnce(new Error("checksum mismatch"));

    await useUpdaterStore.getState().installUpdate();
    expect(useUpdaterStore.getState().status).toBe("error");
    expect(useUpdaterStore.getState().error).toBe("checksum mismatch");
    expect(unlisten).toHaveBeenCalledTimes(1);

    onUpdateProgressMock.mockResolvedValueOnce(unlisten);
    installAppUpdateMock.mockRejectedValueOnce("disk full");
    await useUpdaterStore.getState().installUpdate();
    expect(useUpdaterStore.getState().error).toBe("disk full");

    useUpdaterStore.getState().dismiss();
    expect(useUpdaterStore.getState().dismissed).toBe(true);
  });
});
