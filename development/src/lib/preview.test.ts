import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import {
  isHtmlFilePath,
  notifyLivePreviewChange,
  openExternalPreviewUrl,
  startLivePreviewServer,
  stopLivePreviewServer,
} from "@/lib/preview";

describe("preview helpers & IPC wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("identifies HTML file paths case-insensitively", () => {
    expect(isHtmlFilePath("index.html")).toBe(true);
    expect(isHtmlFilePath("PAGE.HTM")).toBe(true);
    expect(isHtmlFilePath("app.tsx")).toBe(false);
    expect(isHtmlFilePath(null)).toBe(false);
    expect(isHtmlFilePath(undefined)).toBe(false);
  });

  it("invokes Tauri live preview commands with expected payloads", async () => {
    invokeMock.mockResolvedValueOnce({ port: 4000, baseUrl: "http://127.0.0.1:4000", url: "http://127.0.0.1:4000/index.html" });
    const info = await startLivePreviewServer("/proj/index.html");
    expect(info.port).toBe(4000);
    expect(invokeMock).toHaveBeenCalledWith("preview_start", { initialFile: "/proj/index.html" });

    invokeMock.mockResolvedValueOnce({ port: 4000, baseUrl: "http://127.0.0.1:4000", url: "http://127.0.0.1:4000" });
    await startLivePreviewServer();
    expect(invokeMock).toHaveBeenCalledWith("preview_start", { initialFile: null });

    invokeMock.mockResolvedValueOnce(undefined);
    await stopLivePreviewServer();
    expect(invokeMock).toHaveBeenCalledWith("preview_stop");

    invokeMock.mockResolvedValueOnce(undefined);
    await notifyLivePreviewChange("/proj/style.css");
    expect(invokeMock).toHaveBeenCalledWith("preview_notify_change", { path: "/proj/style.css" });

    invokeMock.mockResolvedValueOnce(undefined);
    await openExternalPreviewUrl("http://127.0.0.1:4000");
    expect(invokeMock).toHaveBeenCalledWith("open_external_url", { url: "http://127.0.0.1:4000" });
  });
});
