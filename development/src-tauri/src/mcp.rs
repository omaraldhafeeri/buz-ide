use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub server_id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_schema")]
    pub input_schema: Value,
}

fn default_schema() -> Value {
    json!({ "type": "object", "properties": {} })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub id: String,
    pub name: String,
    pub command: String,
    pub args: Vec<String>,
    pub env: HashMap<String, String>,
    pub enabled: bool,
    pub connected: bool,
    pub tool_count: usize,
    pub tools: Vec<McpToolInfo>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolCallResult {
    pub ok: bool,
    pub content: String,
    pub is_error: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct McpFileEntry {
    #[serde(default)]
    name: Option<String>,
    command: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: HashMap<String, String>,
    #[serde(default = "default_true")]
    enabled: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct McpFileFormat {
    #[serde(rename = "mcpServers", default)]
    mcp_servers: HashMap<String, McpFileEntry>,
}

struct McpConnection {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
    tools: Vec<McpToolInfo>,
}

impl McpConnection {
    fn send_json(&mut self, payload: &Value) -> Result<(), String> {
        let mut line = serde_json::to_string(payload)
            .map_err(|e| format!("Failed to serialize MCP JSON-RPC message: {e}"))?;
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("Failed to write to MCP server stdin: {e}"))
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        self.send_json(&req)?;

        // Read lines until we find a matching JSON-RPC response id (skip notifications/logs)
        for _ in 0..200 {
            let mut line = String::new();
            let n = self
                .stdout
                .read_line(&mut line)
                .map_err(|e| format!("Failed to read MCP server stdout: {e}"))?;
            if n == 0 {
                return Err("MCP server closed stdout unexpectedly.".into());
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            if msg.get("id").and_then(|v| v.as_u64()) == Some(id) {
                if let Some(err) = msg.get("error") {
                    let message = err
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown MCP JSON-RPC error");
                    return Err(format!("MCP error ({method}): {message}"));
                }
                return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
            }
        }
        Err(format!("Timed out waiting for MCP response to '{method}'."))
    }

    fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        let notif = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });
        self.send_json(&notif)
    }
}

impl Drop for McpConnection {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone, Default)]
pub struct McpClientState {
    connections: Arc<Mutex<HashMap<String, McpConnection>>>,
    last_errors: Arc<Mutex<HashMap<String, String>>>,
}

pub fn mcp_config_path(workspace_root: Option<&Path>) -> PathBuf {
    if let Some(root) = workspace_root {
        return root.join(".buz").join("mcp.json");
    }
    if let Some(home) = dirs::home_dir() {
        return home.join(".buz").join("mcp.json");
    }
    PathBuf::from(".buz").join("mcp.json")
}

pub fn load_mcp_configs(workspace_root: Option<&Path>) -> Vec<McpServerConfig> {
    let path = mcp_config_path(workspace_root);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(parsed) = serde_json::from_str::<McpFileFormat>(&raw) else {
        return Vec::new();
    };
    let mut list: Vec<McpServerConfig> = parsed
        .mcp_servers
        .into_iter()
        .map(|(id, entry)| McpServerConfig {
            name: entry.name.unwrap_or_else(|| id.clone()),
            id,
            command: entry.command,
            args: entry.args,
            env: entry.env,
            enabled: entry.enabled,
        })
        .collect();
    list.sort_by(|a, b| a.id.cmp(&b.id));
    list
}

pub fn save_mcp_configs(
    workspace_root: Option<&Path>,
    configs: &[McpServerConfig],
) -> Result<(), String> {
    let path = mcp_config_path(workspace_root);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create MCP config directory: {e}"))?;
    }
    let mut map = HashMap::new();
    for cfg in configs {
        map.insert(
            cfg.id.clone(),
            McpFileEntry {
                name: if cfg.name.trim().is_empty() {
                    None
                } else {
                    Some(cfg.name.clone())
                },
                command: cfg.command.clone(),
                args: cfg.args.clone(),
                env: cfg.env.clone(),
                enabled: cfg.enabled,
            },
        );
    }
    let file = McpFileFormat { mcp_servers: map };
    let json_text = serde_json::to_string_pretty(&file)
        .map_err(|e| format!("Failed to serialize mcp.json: {e}"))?;
    fs::write(&path, json_text).map_err(|e| format!("Failed to write {}: {e}", path.display()))
}

pub fn sanitize_mcp_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    cleaned.trim_matches('-').to_string()
}

pub fn mcp_tool_wire_name(server_id: &str, tool_name: &str) -> String {
    let s = sanitize_mcp_id(server_id).replace('-', "_");
    let t: String = tool_name
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
        .collect();
    format!("mcp__{s}__{t}")
}

pub fn parse_mcp_tool_wire_name(wire: &str) -> Option<(String, String)> {
    let rest = wire.strip_prefix("mcp__")?;
    let (server, tool) = rest.split_once("__")?;
    if server.is_empty() || tool.is_empty() {
        return None;
    }
    Some((server.to_string(), tool.to_string()))
}

impl McpClientState {
    pub fn list_statuses(&self, workspace_root: Option<&Path>) -> Vec<McpServerStatus> {
        let configs = load_mcp_configs(workspace_root);
        let conns = self.connections.lock().ok();
        let errs = self.last_errors.lock().ok();

        configs
            .into_iter()
            .map(|cfg| {
                let conn = conns.as_ref().and_then(|m| m.get(&cfg.id));
                let tools = conn.map(|c| c.tools.clone()).unwrap_or_default();
                let connected = conn.is_some();
                let error = errs.as_ref().and_then(|m| m.get(&cfg.id).cloned());
                McpServerStatus {
                    id: cfg.id,
                    name: cfg.name,
                    command: cfg.command,
                    args: cfg.args,
                    env: cfg.env,
                    enabled: cfg.enabled,
                    connected,
                    tool_count: tools.len(),
                    tools,
                    error,
                }
            })
            .collect()
    }

    pub fn connect_server(
        &self,
        cfg: &McpServerConfig,
        workspace_root: Option<&Path>,
    ) -> Result<McpServerStatus, String> {
        if cfg.command.trim().is_empty() {
            return Err("MCP server command cannot be empty.".into());
        }

        // Disconnect any prior instance for this server ID
        self.disconnect_server(&cfg.id);

        let raw_cmd = cfg.command.trim();
        #[cfg(target_os = "windows")]
        let mut cmd = {
            let lower = raw_cmd.to_ascii_lowercase();
            let needs_cmd_shell = matches!(
                lower.as_str(),
                "npx" | "npm" | "pnpm" | "yarn" | "bunx" | "uvx"
            ) || lower.ends_with(".cmd")
                || lower.ends_with(".bat");
            if needs_cmd_shell {
                let mut c = Command::new("cmd");
                c.arg("/C").arg(raw_cmd).args(&cfg.args);
                c
            } else {
                let mut c = Command::new(raw_cmd);
                c.args(&cfg.args);
                c
            }
        };
        #[cfg(not(target_os = "windows"))]
        let mut cmd = {
            let mut c = Command::new(raw_cmd);
            c.args(&cfg.args);
            c
        };
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if let Some(root) = workspace_root {
            if root.is_dir() {
                cmd.current_dir(root);
            }
        }
        for (k, v) in &cfg.env {
            if !k.trim().is_empty() {
                cmd.env(k.trim(), v);
            }
        }
        #[cfg(target_os = "windows")]
        {
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd.spawn().map_err(|e| {
            let msg = format!("Failed to spawn MCP server '{}' ({}): {e}", cfg.id, cfg.command);
            if let Ok(mut errs) = self.last_errors.lock() {
                errs.insert(cfg.id.clone(), msg.clone());
            }
            msg
        })?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to open stdin for MCP server".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to open stdout for MCP server".to_string())?;
        let stderr_buf: Arc<Mutex<String>> = Arc::new(Mutex::new(String::new()));
        if let Some(stderr) = child.stderr.take() {
            let buf_clone = Arc::clone(&stderr_buf);
            std::thread::spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(mut b) = buf_clone.lock() {
                        if b.len() < 2000 {
                            if !b.is_empty() {
                                b.push('\n');
                            }
                            b.push_str(line.trim());
                        }
                    }
                }
            });
        }

        let mut conn = McpConnection {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 1,
            tools: Vec::new(),
        };

        // 1. Official MCP initialize handshake
        let init_res = conn.request(
            "initialize",
            json!({
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {
                    "name": "buz-ide",
                    "version": "0.1.0"
                }
            }),
        );
        if let Err(err) = init_res {
            std::thread::sleep(std::time::Duration::from_millis(80));
            let stderr_note = stderr_buf
                .lock()
                .ok()
                .map(|b| b.trim().to_string())
                .filter(|b| !b.is_empty());
            let full_err = match stderr_note {
                Some(note) => format!("{err} — Server stderr: {note}"),
                None => err,
            };
            if let Ok(mut errs) = self.last_errors.lock() {
                errs.insert(cfg.id.clone(), full_err.clone());
            }
            return Err(full_err);
        }

        // 2. Send initialized notification
        let _ = conn.notify("notifications/initialized", json!({}));

        // 3. Discover tools via tools/list
        let list_res = conn.request("tools/list", json!({}))?;
        let raw_tools = list_res
            .get("tools")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();

        let mut tools = Vec::with_capacity(raw_tools.len());
        for t in raw_tools {
            let name = t
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if name.is_empty() {
                continue;
            }
            let description = t
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let input_schema = t
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(default_schema);
            tools.push(McpToolInfo {
                server_id: cfg.id.clone(),
                name,
                description,
                input_schema,
            });
        }

        conn.tools = tools.clone();
        if let Ok(mut errs) = self.last_errors.lock() {
            errs.remove(&cfg.id);
        }
        if let Ok(mut conns) = self.connections.lock() {
            conns.insert(cfg.id.clone(), conn);
        }

        Ok(McpServerStatus {
            id: cfg.id.clone(),
            name: cfg.name.clone(),
            command: cfg.command.clone(),
            args: cfg.args.clone(),
            env: cfg.env.clone(),
            enabled: cfg.enabled,
            connected: true,
            tool_count: tools.len(),
            tools,
            error: None,
        })
    }

    pub fn disconnect_server(&self, server_id: &str) {
        if let Ok(mut conns) = self.connections.lock() {
            conns.remove(server_id);
        }
    }

    pub fn list_connected_tools(&self) -> Vec<McpToolInfo> {
        let Ok(conns) = self.connections.lock() else {
            return Vec::new();
        };
        let mut all = Vec::new();
        for conn in conns.values() {
            all.extend(conn.tools.iter().cloned());
        }
        all.sort_by(|a, b| (&a.server_id, &a.name).cmp(&(&b.server_id, &b.name)));
        all
    }

    pub fn call_tool(
        &self,
        server_id: &str,
        tool_name: &str,
        arguments: Value,
    ) -> Result<McpToolCallResult, String> {
        let mut conns = self
            .connections
            .lock()
            .map_err(|_| "MCP connection lock poisoned".to_string())?;
        // Support both exact server_id and sanitized underscore match from LLM wire names
        let resolved_key = if conns.contains_key(server_id) {
            server_id.to_string()
        } else {
            conns
                .keys()
                .find(|k| sanitize_mcp_id(k).replace('-', "_") == server_id)
                .cloned()
                .ok_or_else(|| format!("MCP server '{server_id}' is not connected."))?
        };
        let conn = conns
            .get_mut(&resolved_key)
            .ok_or_else(|| format!("MCP server '{server_id}' is not connected."))?;

        let result = conn.request(
            "tools/call",
            json!({
                "name": tool_name,
                "arguments": arguments,
            }),
        )?;

        let is_error = result
            .get("isError")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let content = if let Some(arr) = result.get("content").and_then(|v| v.as_array()) {
            let parts: Vec<String> = arr
                .iter()
                .filter_map(|item| {
                    if let Some(txt) = item.get("text").and_then(|v| v.as_str()) {
                        Some(txt.to_string())
                    } else {
                        serde_json::to_string(item).ok()
                    }
                })
                .collect();
            parts.join("\n")
        } else {
            serde_json::to_string_pretty(&result).unwrap_or_default()
        };

        Ok(McpToolCallResult {
            ok: !is_error,
            content,
            is_error,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn wire_name_round_trips() {
        let wire = mcp_tool_wire_name("my-server", "query_db");
        assert_eq!(wire, "mcp__my_server__query_db");
        assert_eq!(
            parse_mcp_tool_wire_name(&wire),
            Some(("my_server".into(), "query_db".into()))
        );
        assert_eq!(parse_mcp_tool_wire_name("read_file"), None);
    }

    #[test]
    fn saves_and_loads_mcp_json_config() {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let tmp = std::env::temp_dir().join(format!("buz-mcp-test-{stamp}"));
        fs::create_dir_all(&tmp).unwrap();

        let cfg = McpServerConfig {
            id: "filesystem".into(),
            name: "Filesystem".into(),
            command: "npx".into(),
            args: vec!["-y".into(), "@modelcontextprotocol/server-filesystem".into()],
            env: HashMap::new(),
            enabled: true,
        };
        save_mcp_configs(Some(&tmp), std::slice::from_ref(&cfg)).unwrap();
        let loaded = load_mcp_configs(Some(&tmp));
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "filesystem");
        assert_eq!(loaded[0].command, "npx");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn connects_lists_and_calls_real_stdio_mcp_server() {
        let py_script = r#"
import json, sys
for raw in sys.stdin:
    raw = raw.strip()
    if not raw:
        continue
    msg = json.loads(raw)
    method = msg.get("method")
    mid = msg.get("id")
    if method == "initialize":
        resp = {"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}}, "serverInfo": {"name": "mock-mcp", "version": "1.0"}}}
        print(json.dumps(resp), flush=True)
    elif method == "tools/list":
        resp = {"jsonrpc": "2.0", "id": mid, "result": {"tools": [{"name": "echo_upper", "description": "Uppercase text", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}}]}}
        print(json.dumps(resp), flush=True)
    elif method == "tools/call":
        args = msg.get("params", {}).get("arguments", {})
        out = str(args.get("text", "")).upper()
        resp = {"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": out}], "isError": False}}
        print(json.dumps(resp), flush=True)
"#;
        let state = McpClientState::default();
        let cfg = McpServerConfig {
            id: "mock-echo".into(),
            name: "Mock Echo".into(),
            command: "python3".into(),
            args: vec!["-u".into(), "-c".into(), py_script.into()],
            env: HashMap::new(),
            enabled: true,
        };

        let status = state
            .connect_server(&cfg, None)
            .expect("should connect to mock stdio MCP server");
        assert!(status.connected);
        assert_eq!(status.tool_count, 1);
        assert_eq!(status.tools[0].name, "echo_upper");

        let call = state
            .call_tool("mock-echo", "echo_upper", json!({ "text": "hello buz" }))
            .expect("should call MCP tool");
        assert!(call.ok);
        assert_eq!(call.content, "HELLO BUZ");

        state.disconnect_server("mock-echo");
        assert!(state.list_connected_tools().is_empty());
    }
}
