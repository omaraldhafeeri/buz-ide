// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SettingsModal } from "./SettingsModal";
import { useConfigStore } from "@/store/configStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useMcpStore } from "@/store/mcpStore";
import { useUpdaterStore } from "@/store/updaterStore";
import { FALLBACK_CONFIG } from "@/lib/config";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("SettingsModal component", () => {
  beforeEach(() => {
    useConfigStore.setState({
      config: structuredClone(FALLBACK_CONFIG),
      configPath: "/workspace/config.json",
      settingsOpen: false,
      settingsSection: "ai",
      saving: false,
      error: null,
      closeSettings: vi.fn(),
      saveConfig: vi.fn().mockResolvedValue(undefined),
    });
    useWorkspaceStore.setState({ openFile: vi.fn().mockResolvedValue(undefined) });
    useMcpStore.setState({
      servers: [],
      contributedPresets: [],
      loadServers: vi.fn().mockResolvedValue(undefined),
    });
    useUpdaterStore.setState({
      status: "idle",
      checkManually: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders nothing when settingsOpen is false", () => {
    const { container } = render(<SettingsModal />);
    expect(container.firstChild).toBeNull();
  });

  it("opens on requested section, switches to MCP Servers section, and closes on Escape", () => {
    const closeSpy = vi.fn();
    useConfigStore.setState({
      settingsOpen: true,
      settingsSection: "ai",
      closeSettings: closeSpy,
    });

    render(<SettingsModal />);
    expect(screen.getByRole("heading", { name: "AI Mentor" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /MCP Servers/i }));
    expect(screen.getByTestId("mcp-settings-section")).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("navigates across all settings sections and filters via search + Clear search button", () => {
    useConfigStore.setState({ settingsOpen: true, settingsSection: "ai" });

    render(<SettingsModal />);
    for (const sec of ["appearance", "editor", "terminal", "extensions", "workspace"] as const) {
      fireEvent.click(screen.getByTestId(`settings-nav-${sec}`));
    }
    fireEvent.click(screen.getByTestId("settings-nav-editor"));
    expect(screen.getByTestId("ui-zoom-in-btn")).toBeTruthy();

    const searchInput = screen.getByTestId("settings-search") as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "word wrap" } });
    expect(screen.getByTestId("settings-nav-editor")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(searchInput.value).toBe("");
  });

  it("edits AI timers, Editor zoom/fonts/toggles, Terminal shell & run commands, Extensions hosts, and Workspace ignore patterns", () => {
    const saveSpy = vi.fn().mockResolvedValue(undefined);
    const checkManually = vi.fn().mockResolvedValue(undefined);
    useConfigStore.setState({
      settingsOpen: true,
      settingsSection: "ai",
      saveConfig: saveSpy,
    });
    useUpdaterStore.setState({ status: "idle", checkManually });

    render(<SettingsModal />);

    // 1. AI section inputs & toggle
    fireEvent.change(screen.getByLabelText("Auto-Sync Idle Minutes"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Stuck-Split Idle Minutes"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("Max Sub-Splits"), { target: { value: "4" } });
    const aiSwitches = screen.getAllByRole("switch");
    if (aiSwitches.length > 0) fireEvent.click(aiSwitches[0]);

    // 2. Editor section: zoom in/out/reset, UI scale, font families, font size slider, toggles, auto-save, languages
    fireEvent.click(screen.getByTestId("settings-nav-editor"));
    fireEvent.click(screen.getByTestId("ui-zoom-in-btn"));
    fireEvent.click(screen.getByTestId("ui-zoom-out-btn"));
    fireEvent.click(screen.getByTestId("ui-zoom-reset-btn"));
    fireEvent.click(screen.getByTestId("ui-scale-comfortable"));
    fireEvent.change(screen.getByTestId("ui-font-family-input"), { target: { value: "Inter" } });
    fireEvent.change(screen.getByTestId("code-font-family-input"), { target: { value: "Fira Code" } });
    fireEvent.change(screen.getByTestId("editor-font-size-slider"), { target: { value: "16" } });
    fireEvent.change(screen.getByLabelText("Auto-Save Interval Minutes"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Chat Language"), { target: { value: "ar" } });
    fireEvent.change(screen.getByLabelText("To-Do Titles Language"), { target: { value: "en" } });
    for (const sw of screen.getAllByRole("switch")) {
      fireEvent.click(sw);
    }

    // 3. Terminal section: shell, project run command, add/edit/remove extension run command
    fireEvent.click(screen.getByTestId("settings-nav-terminal"));
    fireEvent.change(screen.getByLabelText("Default Shell"), { target: { value: "pwsh.exe" } });
    fireEvent.change(screen.getByLabelText("Project Run Command"), { target: { value: "cargo run" } });
    fireEvent.change(screen.getByPlaceholderText(".ts"), { target: { value: ".rb" } });
    fireEvent.change(screen.getByPlaceholderText('npx tsx "${file}"'), { target: { value: 'ruby "${file}"' } });
    fireEvent.click(screen.getByRole("button", { name: /^Add$/i }));
    expect(screen.getByLabelText("Run command for .rb")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Run command for .rb"), { target: { value: 'ruby -w "${file}"' } });
    fireEvent.click(screen.getByLabelText("Remove .rb"));

    // 4. Extensions section: custom registry URL, add/remove trusted host, check for updates
    fireEvent.click(screen.getByTestId("settings-nav-extensions"));
    fireEvent.change(screen.getByLabelText("Custom Registry URL"), { target: { value: "https://example.org/reg.json" } });
    fireEvent.change(screen.getByPlaceholderText(/Add trusted hostname/i), { target: { value: "nodejs.org" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Host/i }));
    expect(screen.getByLabelText("Remove host nodejs.org")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Remove host nodejs.org"));
    for (const sw of screen.getAllByRole("switch")) {
      fireEvent.click(sw);
    }


    // 5. Workspace section: add and remove ignore pattern
    fireEvent.click(screen.getByTestId("settings-nav-workspace"));
    fireEvent.change(screen.getByPlaceholderText(/Add ignore pattern/i), { target: { value: ".venv" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/i }));
    expect(screen.getByLabelText("Remove pattern .venv")).toBeTruthy();
    const updBtn = screen.queryByRole("button", { name: /Check for Updates/i });
    if (updBtn) { fireEvent.click(updBtn); expect(checkManually).toHaveBeenCalledTimes(1); }
    fireEvent.click(screen.getByLabelText("Remove pattern .venv"));

    // Save config
    expect(screen.getByTestId("settings-unsaved-badge")).toBeTruthy();
    fireEvent.click(screen.getByTestId("settings-save"));
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it("handles unsaved discard confirmation, reset section/all, cancel, and Open JSON", () => {
    const closeSpy = vi.fn();
    const openFileSpy = vi.fn().mockResolvedValue(undefined);
    useConfigStore.setState({
      settingsOpen: true,
      settingsSection: "editor",
      closeSettings: closeSpy,
    });
    useWorkspaceStore.setState({ openFile: openFileSpy });

    render(<SettingsModal />);

    // Open JSON button
    fireEvent.click(screen.getByRole("button", { name: /Open JSON/i }));
    expect(openFileSpy).toHaveBeenCalledWith("/workspace/config.json");

    // Make a change -> try closing -> shows discard confirmation banner -> Keep editing -> then confirm discard
    fireEvent.click(screen.getByTestId("ui-zoom-in-btn"));
    fireEvent.click(screen.getByLabelText("Close Settings"));
    expect(screen.getByTestId("settings-confirm-discard")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Keep Editing/i }));
    expect(screen.queryByTestId("settings-confirm-discard")).toBeNull();

    // Reset Section and Reset All buttons
    fireEvent.click(screen.getByRole("button", { name: /Reset Section/i }));
    fireEvent.click(screen.getByTestId("ui-zoom-in-btn"));
    fireEvent.click(screen.getByRole("button", { name: /Reset All/i }));

    // Make dirty again and confirm discard
    fireEvent.click(screen.getByTestId("ui-zoom-in-btn"));
    fireEvent.click(screen.getByLabelText("Close Settings"));
    fireEvent.click(screen.getByTestId("settings-confirm-discard"));
    expect(closeSpy).toHaveBeenCalledTimes(2);
  });
});
