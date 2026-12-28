// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { McpServersSection } from "./McpServersSection";
import { useMcpStore } from "@/store/mcpStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("McpServersSection component", () => {
  beforeEach(() => {
    useMcpStore.setState({
      servers: [],
      contributedPresets: [],
      isLoading: false,
      busyIds: {},
      error: null,
      lastCallResult: {},
      loadServers: vi.fn().mockResolvedValue(undefined),
      saveServer: vi.fn().mockResolvedValue(undefined),
      deleteServer: vi.fn().mockResolvedValue(undefined),
      connectServer: vi.fn().mockResolvedValue(undefined),
      disconnectServer: vi.fn().mockResolvedValue(undefined),
      callTool: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("displays total connected tools badge and renders Zero-Trust extension contributed presets", () => {
    useMcpStore.setState({
      servers: [
        {
          id: "fs",
          name: "Filesystem",
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem"],
          env: {},
          enabled: true,
          connected: true,
          toolCount: 4,
          tools: [],
        } as never,
        {
          id: "db",
          name: "SQLite",
          command: "uvx",
          args: [],
          env: {},
          enabled: true,
          connected: false,
          toolCount: 3,
          tools: [],
        } as never,
      ],
      contributedPresets: [
        {
          id: "buz-rust-mcp",
          name: "Rust Analyzer MCP",
          description: "Zero-Trust extension preset",
          command: "rust-mcp",
          args: ["--stdio"],
          extensionId: "rust-pack",
          extensionName: "Rust Pack",
        },
      ],
    });

    render(<McpServersSection />);
    expect(screen.getByTestId("mcp-total-tools-badge").textContent).toContain("4 active tools");

    const presetBtn = screen.getByTestId("mcp-preset-buz-rust-mcp");
    expect(presetBtn.textContent).toContain("Rust Analyzer MCP");
    expect(presetBtn.textContent).toContain("Rust Pack");

    // Clicking opt-in preset opens Add Form pre-filled without auto-executing anything
    fireEvent.click(presetBtn);
    expect(screen.getByTestId("mcp-add-form")).toBeTruthy();
    expect((screen.getByTestId("mcp-input-id") as HTMLInputElement).value).toBe("buz-rust-mcp");
    expect((screen.getByTestId("mcp-input-name") as HTMLInputElement).value).toBe("Rust Analyzer MCP");
  });

  it("validates missing Server ID / Command and saves valid server config cleanly", () => {
    const saveSpy = vi.fn().mockResolvedValue(undefined);
    useMcpStore.setState({ saveServer: saveSpy });

    render(<McpServersSection />);
    expect(screen.queryByTestId("mcp-add-form")).toBeNull();

    fireEvent.click(screen.getByTestId("mcp-add-server-btn"));
    expect(screen.getByTestId("mcp-add-form")).toBeTruthy();

    // Submit empty form -> validation error, saveServer NOT called
    fireEvent.click(screen.getByTestId("mcp-save-server-btn"));
    expect(screen.getByText(/Server ID is required/i)).toBeTruthy();
    expect(saveSpy).not.toHaveBeenCalled();

    // Fill ID only -> command validation error
    fireEvent.change(screen.getByTestId("mcp-input-id"), { target: { value: "custom-fs" } });
    fireEvent.click(screen.getByTestId("mcp-save-server-btn"));
    expect(screen.getByText(/Command is required/i)).toBeTruthy();
    expect(saveSpy).not.toHaveBeenCalled();

    // Fill command + args -> calls saveServer with parsed args
    fireEvent.change(screen.getByTestId("mcp-input-command"), { target: { value: "npx" } });
    fireEvent.change(screen.getByTestId("mcp-input-args"), { target: { value: "-y server-fs ." } });
    fireEvent.click(screen.getByTestId("mcp-save-server-btn"));
    expect(saveSpy).toHaveBeenCalledWith({
      id: "custom-fs",
      name: "custom-fs",
      command: "npx",
      args: ["-y", "server-fs", "."],
      env: {},
      enabled: true,
    });
  });
});
