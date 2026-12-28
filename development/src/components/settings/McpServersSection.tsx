import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Plug,
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  Unplug,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { MCP_SERVER_PRESETS, McpServerPreset } from "@/lib/mcp";
import { useMcpStore } from "@/store/mcpStore";

export function McpServersSection() {
  const {
    servers,
    contributedPresets,
    isLoading,
    busyIds,
    error,
    lastCallResult,
    loadServers,
    saveServer,
    deleteServer,
    connectServer,
    disconnectServer,
    callTool,
  } = useMcpStore();

  const [showAddForm, setShowAddForm] = useState(false);
  const [serverId, setServerId] = useState("");
  const [serverName, setServerName] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [envText, setEnvText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});
  const [toolArgsDraft, setToolArgsDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    void loadServers();
  }, [loadServers]);

  const applyPreset = (preset: McpServerPreset) => {
    setShowAddForm(true);
    setServerId(preset.id);
    setServerName(preset.name);
    setCommand(preset.command);
    setArgsText(preset.args.join(" "));
    setEnvText(preset.envHint ? `${preset.envHint}=` : "");
    setFormError(null);
  };

  const handleSave = async () => {
    setFormError(null);
    const id = serverId.trim();
    const cmd = command.trim();
    if (!id) {
      setFormError("Server ID is required (e.g. filesystem, github, sqlite).");
      return;
    }
    if (!cmd) {
      setFormError("Command is required (e.g. npx, uvx, python, node).");
      return;
    }
    const args = argsText
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const env: Record<string, string> = {};
    for (const rawLine of envText.split("\n")) {
      const line = rawLine.trim();
      if (!line || !line.includes("=")) continue;
      const idx = line.indexOf("=");
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k) env[k] = v;
    }
    try {
      await saveServer({
        id,
        name: serverName.trim() || id,
        command: cmd,
        args,
        env,
        enabled: true,
      });
      setShowAddForm(false);
      setServerId("");
      setServerName("");
      setCommand("");
      setArgsText("");
      setEnvText("");
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRunTool = async (srvId: string, toolName: string) => {
    const key = `${srvId}::${toolName}`;
    const raw = (toolArgsDraft[key] ?? "{}").trim() || "{}";
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      await callTool(srvId, toolName, parsed);
    } catch (e) {
      useMcpStore.setState((st) => ({
        lastCallResult: {
          ...st.lastCallResult,
          [key]: {
            ok: false,
            isError: true,
            content: `Invalid JSON arguments: ${e instanceof Error ? e.message : String(e)}`,
          },
        },
      }));
    }
  };

  const totalConnectedTools = servers.reduce(
    (sum, s) => sum + (s.connected ? s.toolCount : 0),
    0
  );

  return (
    <div data-testid="mcp-settings-section" className="space-y-5">
      {/* Header summary */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-muted/20 p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4 shrink-0 text-foreground" />
            <h3 className="text-sm font-semibold text-foreground">
              MCP Servers (Model Context Protocol)
            </h3>
            <Badge
              variant="outline"
              data-testid="mcp-total-tools-badge"
              className="h-5 shrink-0 px-2 font-mono text-[10px]"
            >
              {totalConnectedTools} active tool{totalConnectedTools === 1 ? "" : "s"}
            </Badge>
          </div>
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">
            Connect standard stdio MCP servers from <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px]">.buz/mcp.json</code>. Discovered tools are injected live into Buz Coder alongside Hashline editing.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={() => void loadServers()}
            disabled={isLoading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="mcp-add-server-btn"
            className="h-8 gap-1.5 text-xs"
            onClick={() => setShowAddForm((v) => !v)}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Server
          </Button>
        </div>
      </div>

      {/* Quick Presets */}
      <div className="space-y-2">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Quick-Add Presets
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {[
            ...MCP_SERVER_PRESETS.map((p) => ({ ...p, extensionName: undefined as string | undefined })),
            ...contributedPresets.filter((cp) => !MCP_SERVER_PRESETS.some((bp) => bp.id === cp.id)),
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-testid={`mcp-preset-${preset.id}`}
              onClick={() => applyPreset(preset)}
              className="flex flex-col items-start gap-1 rounded-lg border border-border bg-background p-3 text-left transition-colors hover:bg-muted/30"
            >
              <div className="flex w-full items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <span>{preset.name}</span>
                  {preset.extensionName && (
                    <span className="rounded bg-violet-500/15 px-1 py-0.5 text-[9px] font-medium text-violet-400">
                      {preset.extensionName}
                    </span>
                  )}
                </span>
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {preset.command}
                </code>
              </div>
              <span className="text-[11px] text-muted-foreground">
                {preset.description}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Add Server Form */}
      {showAddForm && (
        <div
          data-testid="mcp-add-form"
          className="space-y-3 rounded-lg border border-border bg-muted/15 p-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Server ID
              </label>
              <Input
                value={serverId}
                onChange={(e) => setServerId(e.target.value)}
                data-testid="mcp-input-id"
                placeholder="e.g. filesystem"
                className="h-8 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Display Name
              </label>
              <Input
                value={serverName}
                onChange={(e) => setServerName(e.target.value)}
                data-testid="mcp-input-name"
                placeholder="e.g. Local Filesystem"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-muted-foreground">
                Command
              </label>
              <Input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                data-testid="mcp-input-command"
                placeholder="npx / uvx / python"
                className="h-8 text-xs font-mono"
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-muted-foreground">
                Arguments (space-separated)
              </label>
              <Input
                value={argsText}
                onChange={(e) => setArgsText(e.target.value)}
                data-testid="mcp-input-args"
                placeholder="-y @modelcontextprotocol/server-filesystem ."
                className="h-8 text-xs font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-muted-foreground">
              Environment Variables (optional, one KEY=VALUE per line)
            </label>
            <textarea
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              rows={2}
              placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."
              className="w-full rounded-md border border-border bg-background p-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground/40 focus:outline-none"
            />
          </div>

          {formError && (
            <p className="text-xs text-red-400">{formError}</p>
          )}

          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs"
              onClick={() => setShowAddForm(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="mcp-save-server-btn"
              className="h-8 text-xs"
              onClick={() => void handleSave()}
            >
              Save to .buz/mcp.json
            </Button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {error}
        </div>
      )}

      {/* Configured Servers List */}
      <div className="space-y-2.5">
        <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Configured Servers ({servers.length})
        </p>

        {servers.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border py-8 text-center">
            <Plug className="h-6 w-6 text-muted-foreground/50" />
            <p className="text-xs font-medium text-foreground">
              No MCP servers configured yet
            </p>
            <p className="max-w-sm text-[11px] text-muted-foreground">
              Pick a preset above or add any stdio MCP server to give Buz Coder access to external databases, APIs, and tools.
            </p>
          </div>
        ) : (
          servers.map((srv) => {
            const busy = Boolean(busyIds[srv.id]);
            const expanded = Boolean(expandedServers[srv.id]);
            return (
              <div
                key={srv.id}
                data-testid={`mcp-server-card-${srv.id}`}
                className={`rounded-lg border transition-colors ${
                  srv.connected
                    ? "border-emerald-500/35 bg-emerald-500/5"
                    : "border-border bg-background"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 p-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {srv.name}
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {srv.id}
                      </code>
                      {srv.connected ? (
                        <Badge
                          variant="outline"
                          data-testid={`mcp-status-${srv.id}`}
                          className="h-5 gap-1 border-emerald-500/40 bg-emerald-500/10 px-2 text-[10px] text-emerald-500"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Connected · {srv.toolCount} tool{srv.toolCount === 1 ? "" : "s"}
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          data-testid={`mcp-status-${srv.id}`}
                          className="h-5 px-2 text-[10px] text-muted-foreground"
                        >
                          Disconnected
                        </Badge>
                      )}
                    </div>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {srv.command} {srv.args.join(" ")}
                    </p>
                    {srv.error && (
                      <p className="text-[11px] text-red-400">{srv.error}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {srv.connected ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        data-testid={`mcp-disconnect-${srv.id}`}
                        className="h-7 gap-1 px-2.5 text-[11px]"
                        onClick={() => void disconnectServer(srv.id)}
                      >
                        <Unplug className="h-3 w-3" />
                        Disconnect
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        data-testid={`mcp-connect-${srv.id}`}
                        className="h-7 gap-1 px-2.5 text-[11px]"
                        onClick={() => {
                          void connectServer(srv.id).then(() => {
                            setExpandedServers((prev) => ({ ...prev, [srv.id]: true }));
                          });
                        }}
                      >
                        {busy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <PlugZap className="h-3 w-3" />
                        )}
                        Connect
                      </Button>
                    )}

                    {srv.connected && srv.tools.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[11px]"
                        onClick={() =>
                          setExpandedServers((prev) => ({
                            ...prev,
                            [srv.id]: !prev[srv.id],
                          }))
                        }
                      >
                        {expanded ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        Tools
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      disabled={busy}
                      data-testid={`mcp-delete-${srv.id}`}
                      className="h-7 w-7 text-muted-foreground hover:text-red-400"
                      onClick={() => void deleteServer(srv.id)}
                      aria-label={`Delete ${srv.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Expanded Discovered Tools & Live Test Runner */}
                {srv.connected && expanded && srv.tools.length > 0 && (
                  <div className="space-y-2 border-t border-border/60 bg-background/60 p-3">
                    {srv.tools.map((tool) => {
                      const callKey = `${srv.id}::${tool.name}`;
                      const toolBusy = Boolean(busyIds[callKey]);
                      const result = lastCallResult[callKey];
                      return (
                        <div
                          key={tool.name}
                          data-testid={`mcp-tool-${srv.id}-${tool.name}`}
                          className="space-y-2 rounded-md border border-border bg-muted/15 p-2.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <Wrench className="h-3 w-3 shrink-0 text-emerald-500" />
                                <code className="break-all font-mono text-[11px] font-semibold text-foreground">
                                  mcp__{srv.id.replace(/-/g, "_")}__{tool.name}
                                </code>
                              </div>
                              {tool.description && (
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  {tool.description}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Input
                              value={toolArgsDraft[callKey] ?? "{}"}
                              onChange={(e) =>
                                setToolArgsDraft((prev) => ({
                                  ...prev,
                                  [callKey]: e.target.value,
                                }))
                              }
                              data-testid={`mcp-tool-args-${srv.id}-${tool.name}`}
                              placeholder='{"path": "."}'
                              className="h-7 flex-1 font-mono text-[11px]"
                            />
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={toolBusy}
                              data-testid={`mcp-tool-run-${srv.id}-${tool.name}`}
                              className="h-7 gap-1 px-2.5 text-[11px]"
                              onClick={() => void handleRunTool(srv.id, tool.name)}
                            >
                              {toolBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Play className="h-3 w-3" />
                              )}
                              Test Tool
                            </Button>
                          </div>

                          {result && (
                            <pre
                              data-testid={`mcp-tool-output-${srv.id}-${tool.name}`}
                              className={`max-h-32 overflow-auto rounded border p-2 font-mono text-[10px] leading-relaxed ${
                                result.ok
                                  ? "border-emerald-500/30 bg-emerald-500/5 text-foreground"
                                  : "border-red-500/30 bg-red-500/10 text-red-400"
                              }`}
                            >
                              {result.content}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
