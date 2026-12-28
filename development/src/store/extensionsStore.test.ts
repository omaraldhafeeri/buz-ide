import { beforeEach, describe, expect, it, vi } from "vitest";
import * as extLib from "@/lib/extensions";
import * as extSettingsLib from "@/lib/extensionSettings";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useExtensionsStore } from "@/store/extensionsStore";
import { useDapStore } from "@/store/dapStore";

function makeExt(overrides: Partial<extLib.ExtensionEntry> = {}): extLib.ExtensionEntry {
  return {
    id: "python",
    name: "Python",
    subtitle: "Python runtime",
    category: "language",
    version: "3.12.0",
    description: "Python language support",
    publisher: "Buz",
    homepage: "https://python.org",
    license: "PSF",
    official_source: true,
    detect: { binaries: ["python3"], version_args: ["--version"] },
    platforms: {},
    contributes: {
      configuration: {
        title: "Python Settings",
      properties: {
        indentSize: {
          type: "number",
          title: "Indent Size",
          default: 4,
          minimum: 2,
          maximum: 8,
        },
        args: {
          type: "array",
          title: "Extra Args",
          default: ["--strict"],
        },
      },
      },
    },
    ...overrides,
  };
}

describe("sidebar activity bar, preview tab reuse & extensions store", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspaceStore.setState({
      showExplorer: true,
      activeSidebarView: "explorer",
      openTabs: [],
      activeTabId: null,
    });
    useExtensionsStore.setState({
      registryName: "Buz IDE Extensions",
      extensions: [],
      statuses: {},
      settingsById: {},
      settingsLoaded: false,
      savingSettingsIds: {},
      searchQuery: "",
      isLoading: false,
      busyIds: {},
      progressById: {},
      dismissedRecommendations: {},
      error: null,
      hasLoadedOnce: false,
    });
  });

  it("switches between explorer and extensions and collapses on re-click (VS Code behavior)", () => {
    const ws = useWorkspaceStore.getState();
    ws.selectSidebarView("extensions");
    expect(useWorkspaceStore.getState().activeSidebarView).toBe("extensions");
    expect(useWorkspaceStore.getState().showExplorer).toBe(true);

    useWorkspaceStore.getState().selectSidebarView("extensions");
    expect(useWorkspaceStore.getState().showExplorer).toBe(false);

    useWorkspaceStore.getState().selectSidebarView("explorer");
    expect(useWorkspaceStore.getState().showExplorer).toBe(true);
    expect(useWorkspaceStore.getState().activeSidebarView).toBe("explorer");
  });

  it("opens an extension in Preview Mode, activates it over code, and reuses the same tab on another click", () => {
    const ws = useWorkspaceStore.getState();
    ws.newUntitledFile();
    const codeTabId = useWorkspaceStore.getState().activeTabId;
    expect(codeTabId).toBeTruthy();

    useWorkspaceStore.getState().openExtensionTab("go", "Go", false);
    let state = useWorkspaceStore.getState();
    expect(state.openTabs).toHaveLength(2);
    expect(state.activeTabId).toBe("ext:go");
    expect(state.openTabs[1].isPreview).toBe(true);

    useWorkspaceStore.getState().openExtensionTab("python", "Python", false);
    state = useWorkspaceStore.getState();
    expect(state.openTabs).toHaveLength(2);
    expect(state.activeTabId).toBe("ext:python");
    expect(state.openTabs[1].extensionId).toBe("python");
    expect(state.openTabs[1].isPreview).toBe(true);

    useWorkspaceStore.getState().pinTab("ext:python");
    expect(useWorkspaceStore.getState().openTabs[1].isPreview).toBe(false);

    useWorkspaceStore.getState().openExtensionTab("rust", "Rust", false);
    state = useWorkspaceStore.getState();
    expect(state.openTabs).toHaveLength(3);
    expect(state.activeTabId).toBe("ext:rust");
  });

  it("loads registry, statuses, settings, and handles refreshRegistry errors", async () => {
    const py = makeExt();
    vi.spyOn(extLib, "fetchExtensionsRegistry").mockResolvedValueOnce({
      registry_name: "Custom Registry",
      extensions: [py],
    } as never);
    vi.spyOn(extSettingsLib, "loadAllExtensionSettings").mockResolvedValueOnce({
      python: { indentSize: 2 },
    });
    vi.spyOn(extLib, "getExtensionStatuses").mockResolvedValueOnce([
      { id: "python", buz_installed: false, system_detected: true, installed_version: null, system_version: "3.12.0", bin_dir: null },
    ]);

    await useExtensionsStore.getState().refreshRegistry();
    expect(useExtensionsStore.getState().registryName).toBe("Custom Registry");
    expect(useExtensionsStore.getState().statuses.python.system_detected || useExtensionsStore.getState().statuses.python.buz_installed).toBe(true);
    expect(useExtensionsStore.getState().settingsById.python).toEqual({ indentSize: 2 });

    vi.spyOn(extLib, "fetchExtensionsRegistry").mockRejectedValueOnce(new Error("offline"));
    await useExtensionsStore.getState().refreshRegistry();
    expect(useExtensionsStore.getState().error).toBe("offline");
  });

  it("loads, validates, saves, rolls back, and resets extension settings", async () => {
    const py = makeExt();
    vi.spyOn(extSettingsLib, "loadAllExtensionSettings").mockResolvedValueOnce({ python: { indentSize: 2 } });
    await useExtensionsStore.getState().loadSettings();
    expect(useExtensionsStore.getState().settingsLoaded).toBe(true);

    vi.spyOn(extSettingsLib, "loadAllExtensionSettings").mockRejectedValueOnce(new Error("load fail"));
    await useExtensionsStore.getState().loadSettings();
    expect(useExtensionsStore.getState().error).toBe("load fail");

    // Unknown setting
    const badKey = await useExtensionsStore.getState().updateExtensionSetting(py, "unknown", 1);
    expect(badKey.ok).toBe(false);

    // Invalid value
    const badVal = await useExtensionsStore.getState().updateExtensionSetting(py, "indentSize", 99);
    expect(badVal.ok).toBe(false);

    // Valid save
    const saveSpy = vi.spyOn(extSettingsLib, "saveExtensionSettings").mockResolvedValueOnce({});
    const ok = await useExtensionsStore.getState().updateExtensionSetting(py, "indentSize", 6);
    expect(ok.ok).toBe(true);
    expect(saveSpy).toHaveBeenCalledWith("python", { indentSize: 6 });

    // Save rollback on error
    vi.spyOn(extSettingsLib, "saveExtensionSettings").mockRejectedValueOnce(new Error("write fail"));
    const failed = await useExtensionsStore.getState().updateExtensionSetting(py, "indentSize", 8);
    expect(failed.ok).toBe(false);
    expect(useExtensionsStore.getState().settingsById.python).toEqual({ indentSize: 6 });

    // Reset single setting (compacts back to empty and deletes entry)
    vi.spyOn(extSettingsLib, "saveExtensionSettings").mockResolvedValueOnce({});
    await useExtensionsStore.getState().resetExtensionSetting(py, "indentSize");
    expect(useExtensionsStore.getState().settingsById.python).toBeUndefined();

    // Reset array setting & unknown setting no-op
    vi.spyOn(extSettingsLib, "saveExtensionSettings").mockResolvedValueOnce({});
    await useExtensionsStore.getState().resetExtensionSetting(py, "args");
    await useExtensionsStore.getState().resetExtensionSetting(py, "nonexistent");

    // Reset all settings (no-op when absent, success, and rollback on error)
    await useExtensionsStore.getState().resetAllExtensionSettings("python");
    useExtensionsStore.setState({ settingsById: { python: { indentSize: 2 } } });
    vi.spyOn(extSettingsLib, "resetExtensionSettingsRemote").mockResolvedValueOnce(undefined);
    await useExtensionsStore.getState().resetAllExtensionSettings("python");
    expect(useExtensionsStore.getState().settingsById.python).toBeUndefined();

    useExtensionsStore.setState({ settingsById: { python: { indentSize: 2 } } });
    vi.spyOn(extSettingsLib, "resetExtensionSettingsRemote").mockRejectedValueOnce(new Error("reset err"));
    await useExtensionsStore.getState().resetAllExtensionSettings("python");
    expect(useExtensionsStore.getState().settingsById.python).toEqual({ indentSize: 2 });
    expect(useExtensionsStore.getState().error).toBe("reset err");
  });

  it("installs with progress, cancels install, uninstalls, and manages recommendations/search", async () => {
    const py = makeExt();
    useExtensionsStore.setState({ extensions: [py] });
    const unlisten = vi.fn();
    let progressCb: ((evt: extLib.InstallProgressEvent) => void) | null = null;
    vi.spyOn(extLib, "subscribeExtensionProgress").mockImplementationOnce(async (cb) => {
      progressCb = cb;
      return unlisten;
    });
    vi.spyOn(useDapStore.getState(), "loadAdapters").mockResolvedValueOnce(undefined);
    vi.spyOn(extLib, "installExtension").mockImplementationOnce(async () => {
      progressCb?.({
        id: "python",
        stage: "downloading",
        downloaded_bytes: 50,
        total_bytes: 100,
        percent: 50,
        speed_bps: 100,
        message: "50%",
      });
      expect(useExtensionsStore.getState().progressById.python.percent).toBe(50);
      return { id: "python", version: "3.12.0", installed_at: "2026-12-27", install_dir: "/opt", bin_dir: "/opt/bin", sha256: "abc" };
    });
    vi.spyOn(extLib, "getExtensionStatuses").mockResolvedValueOnce([
      { id: "python", buz_installed: true, system_detected: false, installed_version: "3.12.0", system_version: null, bin_dir: "/bin" },
    ]);

    await useExtensionsStore.getState().install(py);
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(useExtensionsStore.getState().busyIds.python).toBeUndefined();
    expect(useExtensionsStore.getState().statuses.python.system_detected || useExtensionsStore.getState().statuses.python.buz_installed).toBe(true);

    // Cancelled install should not overwrite error
    vi.spyOn(extLib, "subscribeExtensionProgress").mockResolvedValueOnce(unlisten);
    vi.spyOn(extLib, "installExtension").mockRejectedValueOnce(new Error("Install cancelled by user"));
    await useExtensionsStore.getState().install(py);
    expect(useExtensionsStore.getState().error).toBeNull();

    // Non-cancelled install error sets error
    vi.spyOn(extLib, "subscribeExtensionProgress").mockResolvedValueOnce(unlisten);
    vi.spyOn(extLib, "installExtension").mockRejectedValueOnce(new Error("sha256 mismatch"));
    await useExtensionsStore.getState().install(py);
    expect(useExtensionsStore.getState().error).toBe("sha256 mismatch");

    // cancelInstall (both absent and active)
    vi.spyOn(extLib, "cancelExtensionInstall").mockResolvedValueOnce(true);
    await useExtensionsStore.getState().cancelInstall("python");
    useExtensionsStore.setState({
      progressById: {
        python: {
          id: "python",
          stage: "downloading",
          downloaded_bytes: 10,
          total_bytes: 100,
          percent: 10,
          speed_bps: 10,
          message: "10%",
        },
      },
    });
    vi.spyOn(extLib, "cancelExtensionInstall").mockRejectedValueOnce(new Error("already done"));
    await useExtensionsStore.getState().cancelInstall("python");
    expect(useExtensionsStore.getState().progressById.python.stage).toBe("cancelled");

    // Uninstall success & error
    vi.spyOn(extLib, "uninstallExtension").mockResolvedValueOnce(undefined);
    vi.spyOn(extLib, "getExtensionStatuses").mockResolvedValueOnce([
      { id: "python", buz_installed: false, system_detected: false, installed_version: null, system_version: null, bin_dir: null },
    ]);
    await useExtensionsStore.getState().uninstall("python");
    expect(useExtensionsStore.getState().statuses.python.buz_installed).toBe(false);

    vi.spyOn(extLib, "uninstallExtension").mockRejectedValueOnce(new Error("perm denied"));
    await useExtensionsStore.getState().uninstall("python");
    expect(useExtensionsStore.getState().error).toBe("perm denied");

    // Simple actions
    useExtensionsStore.getState().setSearchQuery("rust");
    useExtensionsStore.getState().dismissRecommendation("rust");
    useExtensionsStore.getState().clearError();
    expect(useExtensionsStore.getState().searchQuery).toBe("rust");
    expect(useExtensionsStore.getState().dismissedRecommendations.rust).toBe(true);
    expect(useExtensionsStore.getState().error).toBeNull();
  });
});
