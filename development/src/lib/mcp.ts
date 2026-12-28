import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";

export interface McpServerConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpToolInfo {
  serverId: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpServerStatus extends McpServerConfig {
  connected: boolean;
  toolCount: number;
  tools: McpToolInfo[];
  error: string | null;
}

export interface McpToolCallResult {
  ok: boolean;
  content: string;
  isError: boolean;
}

export interface McpServerPreset {
  id: string;
  name: string;
  description: string;
  command: string;
  args: string[];
  envHint?: string;
}

export const MCP_SERVER_PRESETS: McpServerPreset[] = [
  {
    id: "filesystem",
    name: "Filesystem",
    description: "Read, search, and inspect local directories via official MCP server",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
  },
  {
    id: "github",
    name: "GitHub",
    description: "Query issues, pull requests, and repositories",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    envHint: "GITHUB_PERSONAL_ACCESS_TOKEN",
  },
  {
    id: "sqlite",
    name: "SQLite",
    description: "Run read/write SQL queries and inspect schemas",
    command: "uvx",
    args: ["mcp-server-sqlite", "--db-path", "./app.db"],
  },
  {
    id: "fetch",
    name: "Web Fetch",
    description: "Fetch documentation pages and convert HTML to clean Markdown",
    command: "uvx",
    args: ["mcp-server-fetch"],
  },
];

// Browser preview in-memory store for non-Tauri environments & E2E tests
const previewServers = new Map<string, McpServerStatus>();

function buildPreviewToolsForServer(cfg: McpServerConfig): McpToolInfo[] {
  if (cfg.id === "filesystem") {
    return [
      {
        serverId: cfg.id,
        name: "list_directory",
        description: "List files and directories inside the allowed path",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string", description: "Directory path" } },
          required: ["path"],
        },
      },
      {
        serverId: cfg.id,
        name: "read_text_file",
        description: "Read UTF-8 file contents from the allowed filesystem root",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string", description: "File path" } },
          required: ["path"],
        },
      },
    ];
  }
  if (cfg.id === "github") {
    return [
      {
        serverId: cfg.id,
        name: "search_issues",
        description: "Search GitHub issues and pull requests",
        inputSchema: {
          type: "object",
          properties: { q: { type: "string", description: "Search query" } },
          required: ["q"],
        },
      },
    ];
  }
  return [
    {
      serverId: cfg.id,
      name: "ping",
      description: `Health check tool exposed by ${cfg.name || cfg.id}`,
      inputSchema: {
        type: "object",
        properties: { message: { type: "string" } },
      },
    },
  ];
}

export function resetPreviewMcpServers(): void {
  previewServers.clear();
}

export async function mcpListServers(): Promise<McpServerStatus[]> {
  if (!isTauriRuntime()) {
    return Array.from(previewServers.values()).sort((a, b) =>
      a.id.localeCompare(b.id)
    );
  }
  return invoke<McpServerStatus[]>("mcp_list_servers");
}

export async function mcpSaveServer(
  server: McpServerConfig
): Promise<McpServerStatus[]> {
  if (!isTauriRuntime()) {
    const id = server.id
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!id) throw new Error("Server ID must contain letters or numbers.");
    if (!server.command.trim()) throw new Error("Command cannot be empty.");
    const existing = previewServers.get(id);
    previewServers.set(id, {
      ...server,
      id,
      name: server.name.trim() || id,
      connected: existing?.connected ?? false,
      toolCount: existing?.toolCount ?? 0,
      tools: existing?.tools ?? [],
      error: null,
    });
    return mcpListServers();
  }
  return invoke<McpServerStatus[]>("mcp_save_server", { server });
}

export async function mcpDeleteServer(
  serverId: string
): Promise<McpServerStatus[]> {
  if (!isTauriRuntime()) {
    previewServers.delete(serverId);
    return mcpListServers();
  }
  return invoke<McpServerStatus[]>("mcp_delete_server", { serverId });
}

export async function mcpConnectServer(
  serverId: string
): Promise<McpServerStatus> {
  if (!isTauriRuntime()) {
    const existing = previewServers.get(serverId);
    if (!existing) {
      throw new Error(`MCP server '${serverId}' not found.`);
    }
    const tools = buildPreviewToolsForServer(existing);
    const updated: McpServerStatus = {
      ...existing,
      connected: true,
      toolCount: tools.length,
      tools,
      error: null,
    };
    previewServers.set(serverId, updated);
    return updated;
  }
  return invoke<McpServerStatus>("mcp_connect_server", { serverId });
}

export async function mcpDisconnectServer(serverId: string): Promise<void> {
  if (!isTauriRuntime()) {
    const existing = previewServers.get(serverId);
    if (existing) {
      previewServers.set(serverId, {
        ...existing,
        connected: false,
        toolCount: 0,
        tools: [],
      });
    }
    return;
  }
  return invoke<void>("mcp_disconnect_server", { serverId });
}

export async function mcpCallTool(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<McpToolCallResult> {
  if (!isTauriRuntime()) {
    const existing = previewServers.get(serverId);
    if (!existing?.connected) {
      throw new Error(`MCP server '${serverId}' is not connected.`);
    }
    return {
      ok: true,
      isError: false,
      content: JSON.stringify(
        {
          server: serverId,
          tool: toolName,
          arguments: args,
          status: "ok",
        },
        null,
        2
      ),
    };
  }
  return invoke<McpToolCallResult>("mcp_call_tool", {
    serverId,
    toolName,
    arguments: args,
  });
}
