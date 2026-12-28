// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  cancelExtensionInstall,
  ExtensionEntry,
  fetchExtensionsRegistry,
  filterExtensions,
  findMissingExtensionForFile,
  formatBytes,
  formatCategoryLabel,
  formatProgressLabel,
  getExtensionStatuses,
  installExtension,
  subscribeExtensionProgress,
  uninstallExtension,
  type InstallProgressEvent,
} from "@/lib/extensions";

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

const SAMPLE: ExtensionEntry[] = [
  {
    id: "go",
    name: "Go",
    subtitle: "Official Go Toolchain",
    category: "language",
    version: "1.27.5",
    description: "Official Go programming language toolchain.",
    publisher: "The Go Authors",
    homepage: "https://go.dev/dl/",
    license: "BSD-3-Clause",
    official_source: true,
    detect: { binaries: ["go"], version_args: ["version"] },
    run_commands: { ".go": "go run ${file}" },
    platforms: {},
  },
  {
    id: "python",
    name: "Python",
    subtitle: "Standalone CPython 3.14",
    category: "language",
    version: "3.14.11+20261215",
    description: "Complete relocatable CPython with pip and venv.",
    publisher: "Astral / PSF",
    homepage: "https://github.com/astral-sh/python-build-standalone",
    license: "PSF-2.0",
    official_source: true,
    detect: { binaries: ["python3", "python"], version_args: ["--version"] },
    run_commands: { ".py": "python ${file}" },
    platforms: {},
  },
];

describe("extensions helpers", () => {
  it("returns all extensions when search query is blank", () => {
    expect(filterExtensions(SAMPLE, "   ")).toHaveLength(2);
  });

  it("filters by name, subtitle, publisher, and description case-insensitively", () => {
    expect(filterExtensions(SAMPLE, "pip")).toHaveLength(1);
    expect(filterExtensions(SAMPLE, "pip")[0].id).toBe("python");
    expect(filterExtensions(SAMPLE, "cpython")).toHaveLength(1);
    expect(filterExtensions(SAMPLE, "cpython")[0].id).toBe("python");
    expect(filterExtensions(SAMPLE, "GO AUTHORS")).toHaveLength(1);
    expect(filterExtensions(SAMPLE, "nonexistent")).toHaveLength(0);
  });

  it("formats category labels cleanly for UI pills", () => {
    expect(formatCategoryLabel("language")).toBe("Language");
    expect(formatCategoryLabel("theme")).toBe("Theme");
    expect(formatCategoryLabel("mentor")).toBe("Mentor");
    expect(formatCategoryLabel("tool")).toBe("Tool");
    expect(formatCategoryLabel("custom")).toBe("Custom");
    expect(formatCategoryLabel("   ")).toBe("Extension");
  });

  it("formats byte sizes and live install progress labels accurately", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(15 * 1024 * 1024)).toBe("15.0 MB");

    const baseEvt: InstallProgressEvent = {
      id: "python",
      stage: "preparing",
      downloaded_bytes: 50 * 1024 * 1024,
      total_bytes: 100 * 1024 * 1024,
      percent: 50,
      speed_bps: 12 * 1024 * 1024,
      message: "Downloading Python...",
    };

    expect(formatProgressLabel({ ...baseEvt, stage: "preparing" })).toBe("Preparing...");
    expect(formatProgressLabel({ ...baseEvt, stage: "downloading" })).toBe(
      "Downloading 50% · 12.0 MB/s"
    );
    expect(
      formatProgressLabel({ ...baseEvt, stage: "resuming", percent: 25, speed_bps: 0 })
    ).toBe("Resuming 25%...");
    expect(formatProgressLabel({ ...baseEvt, stage: "verifying" })).toBe("Verifying SHA-256...");
    expect(formatProgressLabel({ ...baseEvt, stage: "extracting", percent: 72 })).toBe(
      "Extracting 72%"
    );
    expect(formatProgressLabel({ ...baseEvt, stage: "extracting", percent: null })).toBe(
      "Extracting..."
    );
    expect(formatProgressLabel({ ...baseEvt, stage: "configuring" })).toBe("Finalizing...");
    expect(formatProgressLabel({ ...baseEvt, stage: "done" })).toBe("Ready");
    expect(formatProgressLabel({ ...baseEvt, stage: "cancelled" })).toBe("Cancelled");
    expect(formatProgressLabel({ ...baseEvt, stage: "error", message: "Network failed" })).toBe(
      "Network failed"
    );
    expect(formatProgressLabel({ ...baseEvt, stage: "error", message: "" })).toBe("Installing...");
  });

  it("detects missing language extensions for opened source files", () => {
    const statuses = {
      go: {
        id: "go",
        buz_installed: true,
        system_detected: false,
        installed_version: "1.27.5",
        system_version: null,
        bin_dir: "/tmp/go/bin",
      },
      python: {
        id: "python",
        buz_installed: false,
        system_detected: false,
        installed_version: null,
        system_version: null,
        bin_dir: null,
      },
    };
    expect(findMissingExtensionForFile("main.py", SAMPLE, statuses)?.id).toBe("python");
    expect(findMissingExtensionForFile("main.go", SAMPLE, statuses)).toBeNull();
    expect(findMissingExtensionForFile("README.md", SAMPLE, statuses)).toBeNull();
    expect(findMissingExtensionForFile("Makefile", SAMPLE, statuses)).toBeNull();
  });
});

describe("extensions IPC & browser fallbacks", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedListen.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("returns safe defaults and throws on install/uninstall outside Tauri", async () => {
    const reg = await fetchExtensionsRegistry();
    expect(reg.count).toBe(0);
    expect(reg.extensions).toEqual([]);

    const statuses = await getExtensionStatuses(SAMPLE);
    expect(statuses).toHaveLength(2);
    expect(statuses[0].buz_installed).toBe(false);

    await expect(installExtension(SAMPLE[0])).rejects.toThrow(/desktop app/i);
    await expect(uninstallExtension("go")).rejects.toThrow(/desktop app/i);
    expect(await cancelExtensionInstall("go")).toBe(false);

    const unlisten = await subscribeExtensionProgress(() => {});
    expect(() => unlisten()).not.toThrow();
    expect(mockedInvoke).not.toHaveBeenCalled();
    expect(mockedListen).not.toHaveBeenCalled();
  });

  it("forwards registry, status, install, cancel, uninstall, and progress events in Tauri", async () => {
    setTauri(true);
    mockedInvoke
      .mockResolvedValueOnce({
        schema_version: 1,
        registry_name: "Buz",
        generated_at: "2026-12-01",
        count: 2,
        extensions: SAMPLE,
      })
      .mockResolvedValueOnce([
        {
          id: "go",
          buz_installed: true,
          system_detected: false,
          installed_version: "1.27.5",
          system_version: null,
          bin_dir: "/bin",
        },
      ])
      .mockResolvedValueOnce({
        id: "go",
        version: "1.27.5",
        installed_at: "2026-12-01",
        install_dir: "/ext/go",
        bin_dir: "/ext/go/bin",
        sha256: "abc",
      })
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(undefined);

    const unlistenSpy = vi.fn();
    mockedListen.mockImplementationOnce(async (_evt, cb) => {
      cb({
        event: "extensions://progress",
        id: 1,
        payload: {
          id: "go",
          stage: "done",
          downloaded_bytes: 10,
          total_bytes: 10,
          percent: 100,
          speed_bps: null,
          message: "Done",
        },
      });
      return unlistenSpy;
    });

    const reg = await fetchExtensionsRegistry("https://custom.example/registry.json");
    expect(reg.count).toBe(2);
    expect(mockedInvoke).toHaveBeenCalledWith("extensions_fetch_registry", {
      registryUrlOverride: "https://custom.example/registry.json",
    });

    const statuses = await getExtensionStatuses(SAMPLE);
    expect(statuses[0].buz_installed).toBe(true);
    expect(mockedInvoke).toHaveBeenCalledWith("extensions_get_statuses", {
      extensions: SAMPLE,
    });

    const record = await installExtension(SAMPLE[0]);
    expect(record.id).toBe("go");
    expect(mockedInvoke).toHaveBeenCalledWith("extensions_install", {
      extension: SAMPLE[0],
    });

    expect(await cancelExtensionInstall("go")).toBe(true);
    expect(mockedInvoke).toHaveBeenCalledWith("extensions_cancel_install", { id: "go" });

    await uninstallExtension("go");
    expect(mockedInvoke).toHaveBeenCalledWith("extensions_uninstall", { id: "go" });

    const seen: InstallProgressEvent[] = [];
    const unlisten = await subscribeExtensionProgress((ev) => seen.push(ev));
    expect(mockedListen).toHaveBeenCalledWith("extensions://progress", expect.any(Function));
    expect(seen).toHaveLength(1);
    unlisten();
    expect(unlistenSpy).toHaveBeenCalledOnce();
  });
});
