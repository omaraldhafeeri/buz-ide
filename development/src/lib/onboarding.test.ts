import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => false),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@/lib/config", () => ({ isTauriRuntime: isTauriMock }));

import { detectToolchains } from "@/lib/onboarding";

describe("onboarding toolchain detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns preview toolchains in browser mode and invokes detect_toolchains in Tauri mode", async () => {
    isTauriMock.mockReturnValue(false);
    const preview = await detectToolchains();
    expect(preview.length).toBeGreaterThanOrEqual(5);
    expect(preview.some((t) => t.id === "gcc")).toBe(true);
    expect(invokeMock).not.toHaveBeenCalled();

    isTauriMock.mockReturnValue(true);
    invokeMock.mockResolvedValueOnce([{ id: "python", name: "Python", available: true }]);
    const live = await detectToolchains();
    expect(live).toHaveLength(1);
    expect(invokeMock).toHaveBeenCalledWith("detect_toolchains");
  });
});
