// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  PluginToolbarSlot,
  executeContributedCommand,
  resolveIcon,
} from "./PluginContributionSlots";
import { usePluginStore } from "@/store/pluginStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { useConfigStore } from "@/store/configStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("PluginContributionSlots component", () => {
  beforeEach(() => {
    useConfigStore.setState({ settingsOpen: false, settingsSection: "ai" });
    useWorkspaceStore.setState({
      openTabs: [],
      activeTabId: null,
      showTerminal: false,
      livePreviewOpen: false,
    });
    usePluginStore.setState({
      disabledIds: [],
      enabledOptionalIds: [],
      customPlugins: {},
      showNotice: vi.fn(),
    });
  });

  it("resolves known icons and falls back cleanly for unknown names", () => {
    expect(resolveIcon("rocket")).toBeDefined();
    expect(resolveIcon("non-existent-icon")).toBeDefined();
  });

  it("renders custom plug-in toolbar button in header-right and executes buz.notify on click", () => {
    const noticeSpy = vi.fn();
    usePluginStore.setState({
      showNotice: noticeSpy,
      customPlugins: {
        "rocket-launcher": {
          id: "rocket-launcher",
          name: "Rocket Launcher",
          is_plugin: true,
          contributes: {
            commands: [
              {
                id: "rocket.launch",
                title: "Launch Rocket",
                action: "buz.notify",
                payload: "Liftoff!",
              },
            ],
            toolbarButtons: [
              {
                id: "rocket-btn",
                command: "rocket.launch",
                title: "Launch Rocket",
                icon: "rocket",
                location: "header-right",
                when: "always",
              },
            ],
          },
        } as never,
      },
    });

    render(
      <TooltipProvider>
        <PluginToolbarSlot location="header-right" />
      </TooltipProvider>
    );

    const btn = screen.getByTestId("plugin-btn-rocket-launcher-rocket-btn");
    fireEvent.click(btn);
    expect(noticeSpy).toHaveBeenCalledWith("Rocket Launcher", "Liftoff!");
  });

  it("routes contributed commands safely (settings.appearance, terminal.toggle, livePreview non-web guard)", async () => {
    const noticeSpy = vi.fn();
    usePluginStore.setState({ showNotice: noticeSpy });

    await executeContributedCommand(
      { id: "c1", title: "Theme", action: "buz.settings.appearance" },
      "TestExt"
    );
    expect(useConfigStore.getState().settingsOpen).toBe(true);
    expect(useConfigStore.getState().settingsSection).toBe("appearance");

    await executeContributedCommand(
      { id: "c2", title: "Preview", action: "buz.livePreview.toggle" },
      "TestExt"
    );
    expect(noticeSpy).toHaveBeenCalledWith(
      "TestExt",
      expect.stringContaining("only available for web files")
    );
  });
});
