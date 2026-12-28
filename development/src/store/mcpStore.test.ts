import { beforeEach, describe, expect, it, vi } from "vitest";
import * as mcpLib from "@/lib/mcp";
import { useMcpStore } from "./mcpStore";

describe("mcpStore (MCP client lifecycle & tool execution)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mcpLib.resetPreviewMcpServers();
    useMcpStore.setState({
      servers: [],
      contributedPresets: [],
      isLoading: false,
      busyIds: {},
      error: null,
      lastCallResult: {},
    });
  });

  it("saves, connects, discovers tools, executes a tool, disconnects, and deletes an MCP server", async () => {
    const store = useMcpStore.getState();

    await store.saveServer({
      id: "filesystem",
      name: "Filesystem",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      env: {},
      enabled: true,
    });
    expect(useMcpStore.getState().servers).toHaveLength(1);
    expect(useMcpStore.getState().servers[0].connected).toBe(false);

    await useMcpStore.getState().connectServer("filesystem");
    const connected = useMcpStore.getState().servers[0];
    expect(connected.connected).toBe(true);
    expect(connected.toolCount).toBe(2);
    expect(useMcpStore.getState().getConnectedToolCount()).toBe(2);

    const res = await useMcpStore
      .getState()
      .callTool("filesystem", "list_directory", { path: "." });
    expect(res.ok).toBe(true);
    expect(res.content).toContain("list_directory");

    await useMcpStore.getState().disconnectServer("filesystem");
    expect(useMcpStore.getState().servers[0].connected).toBe(false);
    expect(useMcpStore.getState().getConnectedToolCount()).toBe(0);

    await useMcpStore.getState().deleteServer("filesystem");
    expect(useMcpStore.getState().servers).toHaveLength(0);
  });

  it("loads servers, syncs plugin presets, and registers a contributed server", async () => {
    await useMcpStore.getState().loadServers();
    expect(useMcpStore.getState().isLoading).toBe(false);
    expect(useMcpStore.getState().error).toBeNull();

    useMcpStore.getState().syncPluginMcpServers([
      {
        id: "preset-gh",
        name: "GitHub MCP",
        description: "GitHub tools",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        extensionId: "ext-gh",
        extensionName: "GitHub",
      },
    ]);

    expect(await useMcpStore.getState().registerContributedServer("missing")).toBe(false);
    expect(useMcpStore.getState().error).toContain("missing");

    expect(await useMcpStore.getState().registerContributedServer("preset-gh")).toBe(true);
    expect(useMcpStore.getState().servers.some((s) => s.id === "preset-gh")).toBe(true);
  });

  it("handles errors across loadServers, saveServer, deleteServer, connectServer, disconnectServer, and callTool", async () => {
    vi.spyOn(mcpLib, "mcpListServers").mockRejectedValueOnce(new Error("list boom"));
    await useMcpStore.getState().loadServers();
    expect(useMcpStore.getState().error).toBe("list boom");

    vi.spyOn(mcpLib, "mcpSaveServer").mockRejectedValueOnce(new Error("save boom"));
    await expect(
      useMcpStore.getState().saveServer({
        id: "s1",
        name: "S1",
        command: "node",
        args: [],
        env: {},
        enabled: true,
      })
    ).rejects.toThrow("save boom");
    expect(useMcpStore.getState().error).toBe("save boom");

    useMcpStore.setState({
      servers: [
        {
          id: "s1",
          name: "S1",
          command: "node",
          args: [],
          env: {},
          enabled: true,
          connected: true,
          toolCount: 1,
          tools: [],
          error: null,
        },
        {
          id: "s2",
          name: "S2",
          command: "node",
          args: [],
          env: {},
          enabled: true,
          connected: false,
          toolCount: 0,
          tools: [],
          error: null,
        },
      ],
    });

    vi.spyOn(mcpLib, "mcpConnectServer").mockRejectedValueOnce(new Error("connect boom"));
    await useMcpStore.getState().connectServer("s1");
    expect(useMcpStore.getState().servers[0].connected).toBe(false);
    expect(useMcpStore.getState().servers[0].error).toBe("connect boom");
    expect(useMcpStore.getState().busyIds["s1"]).toBeUndefined();

    vi.spyOn(mcpLib, "mcpDisconnectServer").mockRejectedValueOnce(new Error("disconnect boom"));
    await useMcpStore.getState().disconnectServer("s1");
    expect(useMcpStore.getState().error).toBe("disconnect boom");
    expect(useMcpStore.getState().busyIds["s1"]).toBeUndefined();

    vi.spyOn(mcpLib, "mcpDeleteServer").mockRejectedValueOnce(new Error("delete boom"));
    await useMcpStore.getState().deleteServer("s1");
    expect(useMcpStore.getState().error).toBe("delete boom");
    expect(useMcpStore.getState().busyIds["s1"]).toBeUndefined();

    vi.spyOn(mcpLib, "mcpCallTool").mockRejectedValueOnce(new Error("tool boom"));
    const errRes = await useMcpStore.getState().callTool("s1", "broken", {});
    expect(errRes).toEqual({ ok: false, content: "tool boom", isError: true });
    expect(useMcpStore.getState().lastCallResult["s1::broken"]).toEqual(errRes);
  });
});
