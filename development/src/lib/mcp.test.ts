import { beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => false),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@/lib/config", () => ({ isTauriRuntime: isTauriMock }));

import {
  MCP_SERVER_PRESETS,
  mcpCallTool,
  mcpConnectServer,
  mcpDeleteServer,
  mcpDisconnectServer,
  mcpListServers,
  mcpSaveServer,
  resetPreviewMcpServers,
} from "@/lib/mcp";

describe("mcp client library", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauriMock.mockReturnValue(false);
    resetPreviewMcpServers();
  });

  it("handles preview server CRUD, validation, tool presets (filesystem, github, custom), connect/disconnect, and tool calls", async () => {
    expect(MCP_SERVER_PRESETS.length).toBeGreaterThanOrEqual(4);

    // Validation errors
    await expect(
      mcpSaveServer({ id: "!!!", name: "Bad", command: "node", args: [], env: {}, enabled: true })
    ).rejects.toThrow("Server ID");
    await expect(
      mcpSaveServer({ id: "ok", name: "Bad", command: "   ", args: [], env: {}, enabled: true })
    ).rejects.toThrow("Command cannot be empty");

    // Save filesystem, github, and custom servers
    await mcpSaveServer({ id: "filesystem", name: "Filesystem", command: "npx", args: [], env: {}, enabled: true });
    await mcpSaveServer({ id: "github", name: "GitHub", command: "npx", args: [], env: {}, enabled: true });
    await mcpSaveServer({ id: "My Custom!", name: "", command: "uvx", args: [], env: {}, enabled: true });

    const list = await mcpListServers();
    expect(list.map((s) => s.id)).toEqual(["filesystem", "github", "my-custom"]);
    expect(list[2].name).toBe("my-custom");

    // Connect missing server throws
    await expect(mcpConnectServer("missing")).rejects.toThrow("not found");

    // Call tool before connect throws
    await expect(mcpCallTool("filesystem", "list_directory", {})).rejects.toThrow("not connected");

    // Connect all 3 to verify distinct preview tool presets
    const fsConnected = await mcpConnectServer("filesystem");
    expect(fsConnected.tools.map((t) => t.name)).toContain("list_directory");

    const ghConnected = await mcpConnectServer("github");
    expect(ghConnected.tools.map((t) => t.name)).toContain("search_issues");

    const customConnected = await mcpConnectServer("my-custom");
    expect(customConnected.tools.map((t) => t.name)).toContain("ping");

    // Call tool while connected
    const res = await mcpCallTool("github", "search_issues", { q: "bug" });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("search_issues");

    // Disconnect & delete
    await mcpDisconnectServer("github");
    await mcpDisconnectServer("non-existent");
    const afterDelete = await mcpDeleteServer("github");
    expect(afterDelete.some((s) => s.id === "github")).toBe(false);
  });

  it("delegates all MCP operations to Tauri invoke when in Tauri runtime", async () => {
    isTauriMock.mockReturnValue(true);
    invokeMock.mockResolvedValue([]);

    await mcpListServers();
    expect(invokeMock).toHaveBeenCalledWith("mcp_list_servers");

    const cfg = { id: "fs", name: "FS", command: "npx", args: [], env: {}, enabled: true };
    await mcpSaveServer(cfg);
    expect(invokeMock).toHaveBeenCalledWith("mcp_save_server", { server: cfg });

    await mcpDeleteServer("fs");
    expect(invokeMock).toHaveBeenCalledWith("mcp_delete_server", { serverId: "fs" });

    await mcpConnectServer("fs");
    expect(invokeMock).toHaveBeenCalledWith("mcp_connect_server", { serverId: "fs" });

    await mcpDisconnectServer("fs");
    expect(invokeMock).toHaveBeenCalledWith("mcp_disconnect_server", { serverId: "fs" });

    await mcpCallTool("fs", "ping", { a: 1 });
    expect(invokeMock).toHaveBeenCalledWith("mcp_call_tool", {
      serverId: "fs",
      toolName: "ping",
      arguments: { a: 1 },
    });
  });
});
