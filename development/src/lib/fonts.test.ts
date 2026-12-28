// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const { setZoomMock } = vi.hoisted(() => ({
  setZoomMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ setZoom: setZoomMock }),
}));

import {
  applyUiZoom,
  clampUiZoom,
  resolveCodeFontStack,
  resolveUiFontStack,
  resolveUiScaleRootPx,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
} from "@/lib/fonts";

describe("fonts & UI zoom utilities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("resolves UI and code font stacks for default, system, and custom fonts", () => {
    expect(resolveUiFontStack()).toContain("Inter");
    expect(resolveUiFontStack("default")).toContain("IBM Plex Sans Arabic");
    expect(resolveUiFontStack("system")).toContain("Noto Sans Arabic");
    expect(resolveUiFontStack("Fira Sans")).toMatch(/^"Fira Sans", /);
    expect(resolveUiFontStack("Roboto")).toMatch(/^Roboto, /);

    expect(resolveCodeFontStack()).toContain("JetBrains Mono");
    expect(resolveCodeFontStack("default")).toContain("JetBrains Mono");
    expect(resolveCodeFontStack("system")).toContain("ui-monospace");
    expect(resolveCodeFontStack("Fira Code")).toMatch(/^"Fira Code", /);
    expect(resolveCodeFontStack("Consolas")).toMatch(/^Consolas, /);
  });

  it("resolves UI scale root px and clamps UI zoom safely", () => {
    expect(resolveUiScaleRootPx("compact")).toBe(15);
    expect(resolveUiScaleRootPx("default")).toBe(16.5);
    expect(resolveUiScaleRootPx("comfortable")).toBe(18);
    expect(resolveUiScaleRootPx("unknown")).toBe(16.5);

    expect(clampUiZoom(undefined)).toBe(UI_ZOOM_DEFAULT);
    expect(clampUiZoom(Number.NaN)).toBe(UI_ZOOM_DEFAULT);
    expect(clampUiZoom(0.2)).toBe(UI_ZOOM_MIN);
    expect(clampUiZoom(3.0)).toBe(UI_ZOOM_MAX);
    expect(clampUiZoom(1.14)).toBe(1.1);
  });

  it("applies UI zoom via Tauri webview when available and handles errors silently", async () => {
    expect(await applyUiZoom(1.2)).toBe(1.2);
    expect(setZoomMock).not.toHaveBeenCalled();

    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    setZoomMock.mockResolvedValueOnce(undefined);
    expect(await applyUiZoom(1.3)).toBe(1.3);
    expect(setZoomMock).toHaveBeenCalledWith(1.3);

    setZoomMock.mockRejectedValueOnce(new Error("zoom denied"));
    expect(await applyUiZoom(1.4)).toBe(1.4);
  });
});
