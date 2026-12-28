import { create } from "zustand";
import type { ExtensionMcpServerContribution } from "@/lib/extensions";
import {
  mcpCallTool,
  mcpConnectServer,
  mcpDeleteServer,
  mcpDisconnectServer,
  mcpListServers,
  mcpSaveServer,
  McpServerConfig,
  McpServerStatus,
  McpToolCallResult,
} from "@/lib/mcp";

export interface ContributedMcpPreset extends ExtensionMcpServerContribution {
  extensionId: string;
  extensionName: string;
}

interface McpState {
  servers: McpServerStatus[];
  contributedPresets: ContributedMcpPreset[];
  isLoading: boolean;
  busyIds: Record<string, boolean>;
  error: string | null;
  lastCallResult: Record<string, McpToolCallResult>;
  loadServers: () => Promise<void>;
  syncPluginMcpServers: (presets: ContributedMcpPreset[]) => void;
  registerContributedServer: (presetId: string) => Promise<boolean>;
  saveServer: (cfg: McpServerConfig) => Promise<void>;
  deleteServer: (serverId: string) => Promise<void>;
  connectServer: (serverId: string) => Promise<void>;
  disconnectServer: (serverId: string) => Promise<void>;
  callTool: (
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<McpToolCallResult>;
  getConnectedToolCount: () => number;
}

export const useMcpStore = create<McpState>((set, get) => ({
  servers: [],
  contributedPresets: [],
  isLoading: false,
  busyIds: {},
  error: null,
  lastCallResult: {},

  loadServers: async () => {
    set({ isLoading: true, error: null });
    try {
      const servers = await mcpListServers();
      set({ servers, isLoading: false });
    } catch (e) {
      set({
        isLoading: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  },

  syncPluginMcpServers: (presets) => {
    set({ contributedPresets: presets });
  },

  registerContributedServer: async (presetId) => {
    const preset = get().contributedPresets.find((p) => p.id === presetId);
    if (!preset) {
      set({ error: `MCP server preset "${presetId}" was not found.` });
      return false;
    }
    await get().saveServer({
      id: preset.id,
      name: preset.name,
      command: preset.command,
      args: [...preset.args],
      env: {},
      enabled: true,
    });
    return true;
  },

  saveServer: async (cfg) => {
    set({ error: null });
    try {
      const servers = await mcpSaveServer(cfg);
      set({ servers });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set({ error: msg });
      throw e;
    }
  },

  deleteServer: async (serverId) => {
    set((s) => ({ busyIds: { ...s.busyIds, [serverId]: true }, error: null }));
    try {
      const servers = await mcpDeleteServer(serverId);
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return { servers, busyIds: nextBusy };
      });
    } catch (e) {
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return {
          busyIds: nextBusy,
          error: e instanceof Error ? e.message : String(e),
        };
      });
    }
  },

  connectServer: async (serverId) => {
    set((s) => ({ busyIds: { ...s.busyIds, [serverId]: true }, error: null }));
    try {
      const updated = await mcpConnectServer(serverId);
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return {
          servers: s.servers.map((srv) =>
            srv.id === serverId ? updated : srv
          ),
          busyIds: nextBusy,
        };
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return {
          servers: s.servers.map((srv) =>
            srv.id === serverId ? { ...srv, connected: false, error: msg } : srv
          ),
          busyIds: nextBusy,
          error: msg,
        };
      });
    }
  },

  disconnectServer: async (serverId) => {
    set((s) => ({ busyIds: { ...s.busyIds, [serverId]: true }, error: null }));
    try {
      await mcpDisconnectServer(serverId);
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return {
          servers: s.servers.map((srv) =>
            srv.id === serverId
              ? { ...srv, connected: false, toolCount: 0, tools: [], error: null }
              : srv
          ),
          busyIds: nextBusy,
        };
      });
    } catch (e) {
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[serverId];
        return {
          busyIds: nextBusy,
          error: e instanceof Error ? e.message : String(e),
        };
      });
    }
  },

  callTool: async (serverId, toolName, args) => {
    const key = `${serverId}::${toolName}`;
    set((s) => ({ busyIds: { ...s.busyIds, [key]: true }, error: null }));
    try {
      const result = await mcpCallTool(serverId, toolName, args);
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[key];
        return {
          busyIds: nextBusy,
          lastCallResult: { ...s.lastCallResult, [key]: result },
        };
      });
      return result;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const errResult: McpToolCallResult = {
        ok: false,
        content: msg,
        isError: true,
      };
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[key];
        return {
          busyIds: nextBusy,
          lastCallResult: { ...s.lastCallResult, [key]: errResult },
        };
      });
      return errResult;
    }
  },

  getConnectedToolCount: () => {
    return get().servers.reduce(
      (sum, srv) => sum + (srv.connected ? srv.toolCount : 0),
      0
    );
  },
}));
