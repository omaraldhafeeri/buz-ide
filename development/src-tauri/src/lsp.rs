use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

use crate::extensions::{
    collect_installed_toolchain_bins, collect_installed_toolchain_env, default_toolchains_root,
};

const MAX_LSP_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_SECS: u64 = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnostic {
    pub start_line: u32,
    pub start_character: u32,
    pub end_line: u32,
    pub end_character: u32,
    pub severity: String,
    pub message: String,
    pub source: Option<String>,
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnosticsEvent {
    pub file_path: String,
    pub uri: String,
    pub diagnostics: Vec<LspDiagnostic>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspCompletionItem {
    pub label: String,
    pub kind: String,
    pub detail: Option<String>,
    pub documentation: Option<String>,
    pub insert_text: Option<String>,
    pub sort_text: Option<String>,
    pub filter_text: Option<String>,
    pub replace_start_line: Option<u32>,
    pub replace_start_character: Option<u32>,
    pub replace_end_line: Option<u32>,
    pub replace_end_character: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspHoverResult {
    pub contents: String,
    pub start_line: Option<u32>,
    pub start_character: Option<u32>,
    pub end_line: Option<u32>,
    pub end_character: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspLocation {
    pub file_path: String,
    pub line: u32,
    pub column: u32,
    pub end_line: u32,
    pub end_column: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspServerStatus {
    pub language_id: String,
    pub server_key: String,
    pub server_name: String,
    pub status: String, // "running" | "unavailable" | "error"
    pub install_hint: Option<String>,
    pub error: Option<String>,
}

struct ServerCandidate {
    command: &'static str,
    args: &'static [&'static str],
}

struct ServerSpec {
    server_key: &'static str,
    display_name: &'static str,
    candidates: &'static [ServerCandidate],
    install_hint: &'static str,
}

fn spec_for_language(language_id: &str) -> Option<ServerSpec> {
    match language_id {
        "typescript" | "javascript" | "typescriptreact" | "javascriptreact" => Some(ServerSpec {
            server_key: "typescript",
            display_name: "typescript-language-server",
            candidates: &[
                ServerCandidate {
                    command: "typescript-language-server",
                    args: &["--stdio"],
                },
                ServerCandidate {
                    command: "vtsls",
                    args: &["--stdio"],
                },
            ],
            install_hint: "npm i -g typescript-language-server typescript",
        }),
        "python" => Some(ServerSpec {
            server_key: "python",
            display_name: "pyright",
            candidates: &[
                ServerCandidate {
                    command: "pyright-langserver",
                    args: &["--stdio"],
                },
                ServerCandidate {
                    command: "basedpyright-langserver",
                    args: &["--stdio"],
                },
                ServerCandidate {
                    command: "pylsp",
                    args: &[],
                },
            ],
            install_hint: "npm i -g pyright",
        }),
        "rust" => Some(ServerSpec {
            server_key: "rust",
            display_name: "rust-analyzer",
            candidates: &[ServerCandidate {
                command: "rust-analyzer",
                args: &[],
            }],
            install_hint: "rustup component add rust-analyzer",
        }),
        "go" => Some(ServerSpec {
            server_key: "go",
            display_name: "gopls",
            candidates: &[ServerCandidate {
                command: "gopls",
                args: &[],
            }],
            install_hint: "go install golang.org/x/tools/gopls@latest",
        }),
        "c" | "cpp" => Some(ServerSpec {
            server_key: "cpp",
            display_name: "clangd",
            candidates: &[ServerCandidate {
                command: "clangd",
                args: &[],
            }],
            install_hint: "winget install LLVM.LLVM",
        }),
        "java" => Some(ServerSpec {
            server_key: "java",
            display_name: "jdtls",
            candidates: &[ServerCandidate {
                command: "jdtls",
                args: &[],
            }],
            install_hint: "Install Eclipse JDT Language Server (jdtls)",
        }),
        "html" => Some(ServerSpec {
            server_key: "html",
            display_name: "vscode-html-language-server",
            candidates: &[ServerCandidate {
                command: "vscode-html-language-server",
                args: &["--stdio"],
            }],
            install_hint: "npm i -g vscode-langservers-extracted",
        }),
        "css" => Some(ServerSpec {
            server_key: "css",
            display_name: "vscode-css-language-server",
            candidates: &[ServerCandidate {
                command: "vscode-css-language-server",
                args: &["--stdio"],
            }],
            install_hint: "npm i -g vscode-langservers-extracted",
        }),
        "json" => Some(ServerSpec {
            server_key: "json",
            display_name: "vscode-json-language-server",
            candidates: &[ServerCandidate {
                command: "vscode-json-language-server",
                args: &["--stdio"],
            }],
            install_hint: "npm i -g vscode-langservers-extracted",
        }),
        _ => None,
    }
}

pub fn normalize_doc_key(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let normalized = stripped.replace('\\', "/");
    #[cfg(target_os = "windows")]
    {
        normalized.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        normalized
    }
}

pub fn path_to_file_uri(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let normalized = stripped.replace('\\', "/");

    let mut encoded = String::with_capacity(normalized.len() + 16);
    for (idx, b) in normalized.bytes().enumerate() {
        let keep = b.is_ascii_alphanumeric()
            || matches!(b, b'/' | b'-' | b'_' | b'.' | b'~')
            || (b == b':' && idx == 1);
        if keep {
            encoded.push(b as char);
        } else {
            encoded.push_str(&format!("%{:02X}", b));
        }
    }

    if encoded.starts_with('/') {
        format!("file://{}", encoded)
    } else {
        format!("file:///{}", encoded)
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn file_uri_to_path(uri: &str) -> String {
    let rest = if let Some(s) = uri.strip_prefix("file:///") {
        s
    } else if let Some(s) = uri.strip_prefix("file://") {
        s
    } else {
        return uri.to_string();
    };

    let decoded = percent_decode(rest);
    let bytes = decoded.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        #[cfg(target_os = "windows")]
        {
            return decoded.replace('/', "\\");
        }
        #[cfg(not(target_os = "windows"))]
        {
            return decoded;
        }
    }

    if decoded.starts_with('/') {
        decoded
    } else {
        format!("/{}", decoded)
    }
}

/// Strips LSP snippet syntax (`$0`, `$1`, `${1:arg}`, and nested `${1:foo(${2:bar})}`)
/// cleanly to plain text so raw placeholders never leak into inserted completions.
pub fn strip_snippet_placeholders(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 1 < bytes.len() && matches!(bytes[i + 1], b'$' | b'}' | b'\\') {
            out.push(bytes[i + 1] as char);
            i += 2;
            continue;
        }
        if bytes[i] == b'$' {
            if i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
                i += 2;
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
                continue;
            }
            if i + 1 < bytes.len() && bytes[i + 1] == b'{' {
                // Find matching closing brace accounting for nested `${...}`
                let mut depth = 1usize;
                let mut j = i + 2;
                while j < bytes.len() && depth > 0 {
                    if bytes[j] == b'\\' && j + 1 < bytes.len() {
                        j += 2;
                        continue;
                    }
                    if bytes[j] == b'{' {
                        depth += 1;
                    } else if bytes[j] == b'}' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    j += 1;
                }
                if depth == 0 {
                    let inner = &input[i + 2..j];
                    if let Some((_, default_val)) = inner.split_once(':') {
                        out.push_str(&strip_snippet_placeholders(default_val));
                    }
                    i = j + 1;
                    continue;
                }
            }
        }
        if let Some(ch) = input[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

fn collect_search_dirs() -> Vec<PathBuf> {
    let mut dirs_list = collect_installed_toolchain_bins(&default_toolchains_root());

    if let Some(path_var) = std::env::var_os("PATH") {
        dirs_list.extend(std::env::split_paths(&path_var));
    }

    if let Some(home) = dirs::home_dir() {
        dirs_list.push(home.join(".cargo").join("bin"));
        dirs_list.push(home.join("go").join("bin"));
        dirs_list.push(home.join(".local").join("bin"));
        #[cfg(target_os = "windows")]
        {
            if let Ok(appdata) = std::env::var("APPDATA") {
                dirs_list.push(PathBuf::from(appdata).join("npm"));
            }
            if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
                dirs_list.push(
                    PathBuf::from(&local_appdata)
                        .join("Programs")
                        .join("LLVM")
                        .join("bin"),
                );
            }
        }
    }

    dirs_list
}

fn resolve_executable(command: &str, search_dirs: &[PathBuf]) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let exts: &[&str] = &[".exe", ".cmd", ".bat", ".com"];
    #[cfg(not(target_os = "windows"))]
    let exts: &[&str] = &[""];

    for dir in search_dirs {
        for ext in exts {
            let candidate = dir.join(format!("{}{}", command, ext));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn write_lsp_frame(stdin: &mut ChildStdin, payload: &Value) -> Result<(), String> {
    let body = serde_json::to_string(payload).map_err(|e| format!("JSON serialize error: {}", e))?;
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    stdin
        .write_all(header.as_bytes())
        .map_err(|e| format!("Failed to write LSP header: {}", e))?;
    stdin
        .write_all(body.as_bytes())
        .map_err(|e| format!("Failed to write LSP body: {}", e))?;
    stdin
        .flush()
        .map_err(|e| format!("Failed to flush LSP stdin: {}", e))?;
    Ok(())
}

pub fn read_lsp_frame<R: BufRead + Read>(reader: &mut R) -> Option<Value> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();

    loop {
        line.clear();
        let n = reader.read_line(&mut line).ok()?;
        if n == 0 {
            return None; // EOF
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if content_length.is_some() {
                break;
            }
            continue;
        }
        if let Some((key, val)) = trimmed.split_once(':') {
            if key.eq_ignore_ascii_case("content-length") {
                if let Ok(len) = val.trim().parse::<usize>() {
                    content_length = Some(len);
                }
            }
        }
    }

    let len = content_length?;
    if len == 0 || len > MAX_LSP_MESSAGE_BYTES {
        return None;
    }

    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).ok()?;
    serde_json::from_slice::<Value>(&buf).ok()
}

fn map_severity(code: u64) -> String {
    match code {
        1 => "error".into(),
        2 => "warning".into(),
        3 => "info".into(),
        4 => "hint".into(),
        _ => "info".into(),
    }
}

fn map_completion_kind(kind: u64) -> String {
    match kind {
        2 => "method",
        3 => "function",
        4 => "constructor",
        5 => "property",
        6 => "variable",
        7 => "class",
        8 => "interface",
        9 => "namespace",
        10 => "property",
        12 => "constant",
        13 => "enum",
        14 => "keyword",
        15 => "snippet",
        21 => "constant",
        22 => "class",
        25 => "type",
        _ => "text",
    }
    .into()
}

fn extract_markup_text(val: &Value) -> Option<String> {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        return if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(obj) = val.as_object() {
        if let Some(v) = obj.get("value").and_then(|v| v.as_str()) {
            let trimmed = v.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    if let Some(arr) = val.as_array() {
        let parts: Vec<String> = arr.iter().filter_map(extract_markup_text).collect();
        if !parts.is_empty() {
            return Some(parts.join("\n\n"));
        }
    }
    None
}

fn parse_diagnostics(params: &Value) -> Option<LspDiagnosticsEvent> {
    let uri = params.get("uri")?.as_str()?.to_string();
    let file_path = file_uri_to_path(&uri);
    let arr = params.get("diagnostics")?.as_array()?;

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let range = item.get("range");
        let start = range.and_then(|r| r.get("start"));
        let end = range.and_then(|r| r.get("end"));
        let start_line = start
            .and_then(|p| p.get("line"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;
        let start_character = start
            .and_then(|p| p.get("character"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;
        let end_line = end
            .and_then(|p| p.get("line"))
            .and_then(|v| v.as_u64())
            .unwrap_or(start_line as u64) as u32;
        let end_character = end
            .and_then(|p| p.get("character"))
            .and_then(|v| v.as_u64())
            .unwrap_or(start_character as u64) as u32;

        let severity = map_severity(item.get("severity").and_then(|v| v.as_u64()).unwrap_or(1));
        let message = item
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if message.is_empty() {
            continue;
        }
        let source = item
            .get("source")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let code = item.get("code").and_then(|v| {
            if let Some(s) = v.as_str() {
                Some(s.to_string())
            } else {
                v.as_i64().map(|n| n.to_string())
            }
        });

        out.push(LspDiagnostic {
            start_line,
            start_character,
            end_line,
            end_character,
            severity,
            message,
            source,
            code,
        });
    }

    Some(LspDiagnosticsEvent {
        file_path,
        uri,
        diagnostics: out,
    })
}

fn parse_location_value(item: &Value) -> Option<LspLocation> {
    let (uri, range) = if let Some(u) = item.get("uri").and_then(|v| v.as_str()) {
        (u, item.get("range")?)
    } else {
        let u = item.get("targetUri").and_then(|v| v.as_str())?;
        (
            u,
            item.get("targetSelectionRange")
                .or_else(|| item.get("targetRange"))?,
        )
    };

    let start = range.get("start")?;
    let end = range.get("end").unwrap_or(start);
    let start_line = start.get("line").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let start_col = start.get("character").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
    let end_line = end.get("line").and_then(|v| v.as_u64()).unwrap_or(start_line as u64) as u32;
    let end_col = end.get("character").and_then(|v| v.as_u64()).unwrap_or(start_col as u64) as u32;

    Some(LspLocation {
        file_path: file_uri_to_path(uri),
        line: start_line + 1,
        column: start_col + 1,
        end_line: end_line + 1,
        end_column: end_col + 1,
    })
}

type PendingLspMap = Arc<Mutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>>;

struct LspClient {
    server_name: String,
    stdin: Arc<Mutex<ChildStdin>>,
    child: Mutex<Child>,
    next_id: AtomicI64,
    alive: Arc<AtomicBool>,
    pending: PendingLspMap,
}

impl LspClient {
    fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    fn spawn(
        executable: &Path,
        args: &[&str],
        server_name: String,
        root_dir: &Path,
        app_handle: AppHandle,
        search_dirs: &[PathBuf],
    ) -> Result<Arc<Self>, String> {
        let mut cmd = {
            #[cfg(target_os = "windows")]
            {
                let ext = executable
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .unwrap_or_default();
                if ext == "cmd" || ext == "bat" {
                    let mut c = Command::new("cmd");
                    c.arg("/C").arg(executable).args(args);
                    c
                } else {
                    let mut c = Command::new(executable);
                    c.args(args);
                    c
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                let mut c = Command::new(executable);
                c.args(args);
                c
            }
        };
        cmd.current_dir(root_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        if let Ok(joined) = std::env::join_paths(search_dirs) {
            cmd.env("PATH", joined);
        }
        let extra_env = collect_installed_toolchain_env(&default_toolchains_root());
        for (k, v) in extra_env {
            cmd.env(k, v);
        }

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn {}: {}", server_name, e))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| format!("Failed to open stdin for {}", server_name))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| format!("Failed to open stdout for {}", server_name))?;

        let stdin_arc = Arc::new(Mutex::new(stdin));
        let alive = Arc::new(AtomicBool::new(true));
        let pending: PendingLspMap =
            Arc::new(Mutex::new(HashMap::new()));

        let reader_pending = Arc::clone(&pending);
        let reader_stdin = Arc::clone(&stdin_arc);
        let reader_alive = Arc::clone(&alive);
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Some(msg) = read_lsp_frame(&mut reader) {
                let has_method = msg.get("method").and_then(|v| v.as_str()).is_some();
                let id_opt = msg.get("id");

                if !has_method {
                    if let Some(id_num) = id_opt.and_then(|v| v.as_i64()) {
                        let sender = reader_pending.lock().ok().and_then(|mut m| m.remove(&id_num));
                        if let Some(tx) = sender {
                            if let Some(err) = msg.get("error") {
                                let err_msg = err
                                    .get("message")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("LSP error")
                                    .to_string();
                                let _ = tx.send(Err(err_msg));
                            } else {
                                let res = msg.get("result").cloned().unwrap_or(Value::Null);
                                let _ = tx.send(Ok(res));
                            }
                        }
                    }
                    continue;
                }

                let method = msg.get("method").and_then(|v| v.as_str()).unwrap_or("");
                if let Some(req_id) = id_opt {
                    let result_val = if method == "workspace/configuration" {
                        let count = msg
                            .get("params")
                            .and_then(|p| p.get("items"))
                            .and_then(|i| i.as_array())
                            .map(|a| a.len())
                            .unwrap_or(0);
                        Value::Array(vec![Value::Null; count])
                    } else {
                        Value::Null
                    };
                    let reply = json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": result_val,
                    });
                    if let Ok(mut guard) = reader_stdin.lock() {
                        let _ = write_lsp_frame(&mut guard, &reply);
                    }
                } else if method == "textDocument/publishDiagnostics" {
                    if let Some(params) = msg.get("params") {
                        if let Some(evt) = parse_diagnostics(params) {
                            let _ = app_handle.emit("lsp:diagnostics", &evt);
                        }
                    }
                }
            }

            reader_alive.store(false, Ordering::SeqCst);
            if let Ok(mut map) = reader_pending.lock() {
                for (_, tx) in map.drain() {
                    let _ = tx.send(Err("Language server closed unexpectedly.".into()));
                }
            }
        });

        Ok(Arc::new(Self {
            server_name,
            stdin: stdin_arc,
            child: Mutex::new(child),
            next_id: AtomicI64::new(1),
            alive,
            pending,
        }))
    }

    fn send_notification(&self, method: &str, params: Value) -> Result<(), String> {
        let msg = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        });
        let mut guard = self
            .stdin
            .lock()
            .map_err(|_| "LSP stdin lock poisoned".to_string())?;
        let res = write_lsp_frame(&mut guard, &msg);
        if res.is_err() {
            self.alive.store(false, Ordering::SeqCst);
        }
        res
    }

    async fn send_request(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "LSP pending lock poisoned".to_string())?;
            guard.insert(id, tx);
        }

        let msg = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        if let Err(err) = self
            .stdin
            .lock()
            .map_err(|_| "LSP stdin lock poisoned".to_string())
            .and_then(|mut guard| write_lsp_frame(&mut guard, &msg))
        {
            self.alive.store(false, Ordering::SeqCst);
            if let Ok(mut guard) = self.pending.lock() {
                guard.remove(&id);
            }
            return Err(err);
        }

        match tokio::time::timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("LSP response channel closed.".into()),
            Err(_) => {
                if let Ok(mut guard) = self.pending.lock() {
                    guard.remove(&id);
                }
                Err(format!("LSP request '{}' timed out.", method))
            }
        }
    }

    fn shutdown_sync(&self) {
        self.alive.store(false, Ordering::SeqCst);
        let shutdown_id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let shutdown_req = json!({
            "jsonrpc": "2.0",
            "id": shutdown_id,
            "method": "shutdown",
            "params": Value::Null,
        });
        let exit_notif = json!({
            "jsonrpc": "2.0",
            "method": "exit",
            "params": Value::Null,
        });
        if let Ok(mut guard) = self.stdin.lock() {
            let _ = write_lsp_frame(&mut guard, &shutdown_req);
            let _ = write_lsp_frame(&mut guard, &exit_notif);
        }
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

struct OpenDocState {
    server_key: String,
    uri: String,
    version: i64,
}

#[derive(Default)]
pub struct LspManager {
    inner: Mutex<LspManagerInner>,
    startup_locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

#[derive(Default)]
struct LspManagerInner {
    clients: HashMap<String, Arc<LspClient>>,
    statuses: HashMap<String, LspServerStatus>,
    open_docs: HashMap<String, OpenDocState>,
}

impl LspManager {
    pub fn new() -> Self {
        Self::default()
    }

    fn get_startup_lock(&self, server_key: &str) -> Arc<AsyncMutex<()>> {
        let mut guard = self.startup_locks.lock().expect("startup_locks poisoned");
        Arc::clone(
            guard
                .entry(server_key.to_string())
                .or_insert_with(|| Arc::new(AsyncMutex::new(()))),
        )
    }

    #[allow(clippy::result_large_err)]
    async fn ensure_server(
        &self,
        language_id: &str,
        root_dir: &Path,
        app_handle: AppHandle,
    ) -> Result<(Arc<LspClient>, LspServerStatus), LspServerStatus> {
        let Some(spec) = spec_for_language(language_id) else {
            return Err(LspServerStatus {
                language_id: language_id.to_string(),
                server_key: language_id.to_string(),
                server_name: "none".to_string(),
                status: "unavailable".to_string(),
                install_hint: None,
                error: None,
            });
        };

        // Serialize server startup per server_key so concurrent didOpen calls share one server
        let start_lock = self.get_startup_lock(spec.server_key);
        let _start_guard = start_lock.lock().await;

        // Return existing alive client if already running; evict if dead
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(client) = guard.clients.get(spec.server_key).cloned() {
                if client.is_alive() {
                    let status = LspServerStatus {
                        language_id: language_id.to_string(),
                        server_key: spec.server_key.to_string(),
                        server_name: client.server_name.clone(),
                        status: "running".to_string(),
                        install_hint: Some(spec.install_hint.to_string()),
                        error: None,
                    };
                    return Ok((client, status));
                } else {
                    guard.clients.remove(spec.server_key);
                }
            }
        }

        let search_dirs = collect_search_dirs();
        let mut found: Option<(PathBuf, &ServerCandidate)> = None;
        for cand in spec.candidates {
            if let Some(exe) = resolve_executable(cand.command, &search_dirs) {
                found = Some((exe, cand));
                break;
            }
        }

        let Some((executable, candidate)) = found else {
            let status = LspServerStatus {
                language_id: language_id.to_string(),
                server_key: spec.server_key.to_string(),
                server_name: spec.display_name.to_string(),
                status: "unavailable".to_string(),
                install_hint: Some(spec.install_hint.to_string()),
                error: None,
            };
            if let Ok(mut guard) = self.inner.lock() {
                guard.statuses.insert(spec.server_key.to_string(), status.clone());
            }
            return Err(status);
        };

        let client = match LspClient::spawn(
            &executable,
            candidate.args,
            candidate.command.to_string(),
            root_dir,
            app_handle,
            &search_dirs,
        ) {
            Ok(c) => c,
            Err(e) => {
                let status = LspServerStatus {
                    language_id: language_id.to_string(),
                    server_key: spec.server_key.to_string(),
                    server_name: candidate.command.to_string(),
                    status: "error".to_string(),
                    install_hint: Some(spec.install_hint.to_string()),
                    error: Some(e),
                };
                if let Ok(mut guard) = self.inner.lock() {
                    guard.statuses.insert(spec.server_key.to_string(), status.clone());
                }
                return Err(status);
            }
        };

        let root_uri = path_to_file_uri(root_dir);
        let root_name = root_dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("workspace");

        let init_params = json!({
            "processId": std::process::id(),
            "clientInfo": {
                "name": "Buz IDE",
                "version": "0.1.0"
            },
            "rootUri": root_uri,
            "workspaceFolders": [{
                "uri": root_uri,
                "name": root_name
            }],
            "capabilities": {
                "textDocument": {
                    "synchronization": {
                        "didSave": true,
                        "willSave": false,
                        "dynamicRegistration": false
                    },
                    "completion": {
                        "completionItem": {
                            "snippetSupport": false,
                            "documentationFormat": ["markdown", "plaintext"]
                        }
                    },
                    "hover": {
                        "contentFormat": ["markdown", "plaintext"]
                    },
                    "definition": {
                        "linkSupport": true
                    },
                    "publishDiagnostics": {
                        "relatedInformation": false
                    }
                },
                "workspace": {
                    "workspaceFolders": true
                }
            }
        });

        if let Err(err) = client.send_request("initialize", init_params).await {
            client.shutdown_sync();
            let status = LspServerStatus {
                language_id: language_id.to_string(),
                server_key: spec.server_key.to_string(),
                server_name: candidate.command.to_string(),
                status: "error".to_string(),
                install_hint: Some(spec.install_hint.to_string()),
                error: Some(err),
            };
            if let Ok(mut guard) = self.inner.lock() {
                guard.statuses.insert(spec.server_key.to_string(), status.clone());
            }
            return Err(status);
        }

        let _ = client.send_notification("initialized", json!({}));

        let status = LspServerStatus {
            language_id: language_id.to_string(),
            server_key: spec.server_key.to_string(),
            server_name: candidate.command.to_string(),
            status: "running".to_string(),
            install_hint: Some(spec.install_hint.to_string()),
            error: None,
        };

        if let Ok(mut guard) = self.inner.lock() {
            guard.clients.insert(spec.server_key.to_string(), Arc::clone(&client));
            guard.statuses.insert(spec.server_key.to_string(), status.clone());
        }

        Ok((client, status))
    }

    pub async fn did_open(
        &self,
        language_id: &str,
        file_path: &Path,
        content: &str,
        root_dir: &Path,
        app_handle: AppHandle,
    ) -> LspServerStatus {
        let (client, status) = match self.ensure_server(language_id, root_dir, app_handle).await {
            Ok(pair) => pair,
            Err(status) => return status,
        };

        let key = normalize_doc_key(file_path);
        let uri = path_to_file_uri(file_path);

        let already_open = self
            .inner
            .lock()
            .ok()
            .map(|g| g.open_docs.contains_key(&key))
            .unwrap_or(false);

        if already_open {
            let _ = self.did_change(file_path, content);
            return status;
        }

        let params = json!({
            "textDocument": {
                "uri": uri,
                "languageId": language_id,
                "version": 1,
                "text": content
            }
        });
        let _ = client.send_notification("textDocument/didOpen", params);

        if let Ok(mut guard) = self.inner.lock() {
            guard.open_docs.insert(
                key,
                OpenDocState {
                    server_key: status.server_key.clone(),
                    uri,
                    version: 1,
                },
            );
        }

        status
    }

    pub fn did_change(&self, file_path: &Path, content: &str) -> Result<(), String> {
        let key = normalize_doc_key(file_path);
        let (client, uri, next_version) = {
            let mut guard = self.inner.lock().map_err(|_| "LSP lock poisoned".to_string())?;
            let Some(doc) = guard.open_docs.get_mut(&key) else {
                return Ok(());
            };
            doc.version += 1;
            let version = doc.version;
            let uri = doc.uri.clone();
            let server_key = doc.server_key.clone();
            let Some(client) = guard.clients.get(&server_key).cloned() else {
                return Ok(());
            };
            (client, uri, version)
        };

        if !client.is_alive() {
            return Ok(());
        }

        client.send_notification(
            "textDocument/didChange",
            json!({
                "textDocument": {
                    "uri": uri,
                    "version": next_version
                },
                "contentChanges": [{
                    "text": content
                }]
            }),
        )
    }

    pub fn did_save(&self, file_path: &Path, content: &str) -> Result<(), String> {
        let _ = self.did_change(file_path, content);
        let key = normalize_doc_key(file_path);
        let (client, uri) = {
            let guard = self.inner.lock().map_err(|_| "LSP lock poisoned".to_string())?;
            let Some(doc) = guard.open_docs.get(&key) else {
                return Ok(());
            };
            let Some(client) = guard.clients.get(&doc.server_key).cloned() else {
                return Ok(());
            };
            (client, doc.uri.clone())
        };

        if !client.is_alive() {
            return Ok(());
        }

        client.send_notification(
            "textDocument/didSave",
            json!({
                "textDocument": { "uri": uri },
                "text": content
            }),
        )
    }

    pub fn did_close(&self, file_path: &Path) -> Result<(), String> {
        let key = normalize_doc_key(file_path);
        let (client, uri) = {
            let mut guard = self.inner.lock().map_err(|_| "LSP lock poisoned".to_string())?;
            let Some(doc) = guard.open_docs.remove(&key) else {
                return Ok(());
            };
            let Some(client) = guard.clients.get(&doc.server_key).cloned() else {
                return Ok(());
            };
            (client, doc.uri)
        };

        if !client.is_alive() {
            return Ok(());
        }

        client.send_notification(
            "textDocument/didClose",
            json!({
                "textDocument": { "uri": uri }
            }),
        )
    }

    fn get_doc_client(&self, file_path: &Path) -> Option<(Arc<LspClient>, String)> {
        let key = normalize_doc_key(file_path);
        let guard = self.inner.lock().ok()?;
        let doc = guard.open_docs.get(&key)?;
        let client = guard.clients.get(&doc.server_key)?.clone();
        if !client.is_alive() {
            return None;
        }
        Some((client, doc.uri.clone()))
    }

    pub async fn completion(
        &self,
        file_path: &Path,
        line: u32,
        character: u32,
    ) -> Result<Vec<LspCompletionItem>, String> {
        let Some((client, uri)) = self.get_doc_client(file_path) else {
            return Ok(Vec::new());
        };

        let res = client
            .send_request(
                "textDocument/completion",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character }
                }),
            )
            .await?;

        let items_val = if let Some(arr) = res.as_array() {
            arr.as_slice()
        } else if let Some(arr) = res.get("items").and_then(|v| v.as_array()) {
            arr.as_slice()
        } else {
            return Ok(Vec::new());
        };

        let mut out = Vec::with_capacity(items_val.len().min(100));
        for item in items_val.iter().take(100) {
            let Some(label) = item.get("label").and_then(|v| v.as_str()) else {
                continue;
            };
            let kind = map_completion_kind(item.get("kind").and_then(|v| v.as_u64()).unwrap_or(1));
            let detail = item
                .get("detail")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let documentation = item.get("documentation").and_then(extract_markup_text);
            let raw_insert = item
                .get("textEdit")
                .and_then(|te| te.get("newText"))
                .and_then(|v| v.as_str())
                .or_else(|| item.get("insertText").and_then(|v| v.as_str()));
            let insert_text = raw_insert.map(strip_snippet_placeholders);
            let sort_text = item
                .get("sortText")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let filter_text = item
                .get("filterText")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            let te_range = item.get("textEdit").and_then(|te| te.get("range"));
            let te_start = te_range.and_then(|r| r.get("start"));
            let te_end = te_range.and_then(|r| r.get("end"));
            let replace_start_line = te_start.and_then(|p| p.get("line")).and_then(|v| v.as_u64()).map(|n| n as u32);
            let replace_start_character = te_start.and_then(|p| p.get("character")).and_then(|v| v.as_u64()).map(|n| n as u32);
            let replace_end_line = te_end.and_then(|p| p.get("line")).and_then(|v| v.as_u64()).map(|n| n as u32);
            let replace_end_character = te_end.and_then(|p| p.get("character")).and_then(|v| v.as_u64()).map(|n| n as u32);

            out.push(LspCompletionItem {
                label: label.to_string(),
                kind,
                detail,
                documentation,
                insert_text,
                sort_text,
                filter_text,
                replace_start_line,
                replace_start_character,
                replace_end_line,
                replace_end_character,
            });
        }

        Ok(out)
    }

    pub async fn hover(
        &self,
        file_path: &Path,
        line: u32,
        character: u32,
    ) -> Result<Option<LspHoverResult>, String> {
        let Some((client, uri)) = self.get_doc_client(file_path) else {
            return Ok(None);
        };

        let res = client
            .send_request(
                "textDocument/hover",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character }
                }),
            )
            .await?;

        if res.is_null() {
            return Ok(None);
        }

        let Some(contents) = res.get("contents").and_then(extract_markup_text) else {
            return Ok(None);
        };

        let range = res.get("range");
        let start = range.and_then(|r| r.get("start"));
        let end = range.and_then(|r| r.get("end"));

        Ok(Some(LspHoverResult {
            contents,
            start_line: start
                .and_then(|p| p.get("line"))
                .and_then(|v| v.as_u64())
                .map(|n| n as u32),
            start_character: start
                .and_then(|p| p.get("character"))
                .and_then(|v| v.as_u64())
                .map(|n| n as u32),
            end_line: end
                .and_then(|p| p.get("line"))
                .and_then(|v| v.as_u64())
                .map(|n| n as u32),
            end_character: end
                .and_then(|p| p.get("character"))
                .and_then(|v| v.as_u64())
                .map(|n| n as u32),
        }))
    }

    pub async fn definition(
        &self,
        file_path: &Path,
        line: u32,
        character: u32,
    ) -> Result<Vec<LspLocation>, String> {
        let Some((client, uri)) = self.get_doc_client(file_path) else {
            return Ok(Vec::new());
        };

        let res = client
            .send_request(
                "textDocument/definition",
                json!({
                    "textDocument": { "uri": uri },
                    "position": { "line": line, "character": character }
                }),
            )
            .await?;

        let mut out = Vec::new();
        if let Some(arr) = res.as_array() {
            for item in arr {
                if let Some(loc) = parse_location_value(item) {
                    out.push(loc);
                }
            }
        } else if let Some(loc) = parse_location_value(&res) {
            out.push(loc);
        }
        Ok(out)
    }

    pub fn list_statuses(&self) -> Vec<LspServerStatus> {
        self.inner
            .lock()
            .ok()
            .map(|g| g.statuses.values().cloned().collect())
            .unwrap_or_default()
    }

    pub fn restart_language(&self, language_id: &str) {
        let Some(spec) = spec_for_language(language_id) else {
            return;
        };
        let old_client = if let Ok(mut guard) = self.inner.lock() {
            guard.statuses.remove(spec.server_key);
            guard.open_docs.retain(|_, doc| doc.server_key != spec.server_key);
            guard.clients.remove(spec.server_key)
        } else {
            None
        };
        if let Some(client) = old_client {
            client.shutdown_sync();
        }
    }

    pub fn shutdown_all(&self) {
        let clients: Vec<Arc<LspClient>> = if let Ok(mut guard) = self.inner.lock() {
            guard.open_docs.clear();
            guard.statuses.clear();
            guard.clients.drain().map(|(_, c)| c).collect()
        } else {
            Vec::new()
        };

        for client in clients {
            client.shutdown_sync();
        }
    }
}

impl Drop for LspManager {
    fn drop(&mut self) {
        self.shutdown_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_windows_and_unix_uris() {
        let unix = path_to_file_uri(Path::new("/tmp/my project/main.rs"));
        assert_eq!(unix, "file:///tmp/my%20project/main.rs");
        assert_eq!(file_uri_to_path(&unix), "/tmp/my project/main.rs");

        let win = path_to_file_uri(Path::new(r"\\?\C:\Users\dev user\main.py"));
        assert_eq!(win, "file:///C:/Users/dev%20user/main.py");

        let encoded_colon = file_uri_to_path("file:///c%3A/Users/dev%20user/index.ts");
        assert!(encoded_colon.ends_with("Users/dev user/index.ts") || encoded_colon.ends_with(r"Users\dev user\index.ts"));
    }

    #[test]
    fn strips_lsp_snippet_placeholders_cleanly() {
        assert_eq!(strip_snippet_placeholders("println!(\"${1:msg}\")$0"), "println!(\"msg\")");
        assert_eq!(strip_snippet_placeholders("foo($1, ${2:bar})"), "foo(, bar)");
        assert_eq!(strip_snippet_placeholders("plainText"), "plainText");
    }

    #[test]
    fn reads_framed_json_rpc_message() {
        let body = r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#;
        let frame = format!("Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}", body.len(), body);
        let mut cursor = std::io::Cursor::new(frame.into_bytes());
        let parsed = read_lsp_frame(&mut cursor).expect("frame should parse");
        assert_eq!(parsed["id"], 1);
        assert_eq!(parsed["result"]["ok"], true);
    }

    #[test]
    fn maps_languages_severities_and_completion_kinds() {
        for lang in ["typescript", "typescriptreact", "javascript", "python", "rust", "go", "c", "cpp", "java", "html", "css", "json"] {
            assert!(spec_for_language(lang).is_some(), "expected spec for {lang}");
        }
        assert!(spec_for_language("plaintext").is_none());

        assert_eq!(map_severity(1), "error");
        assert_eq!(map_severity(2), "warning");
        assert_eq!(map_severity(3), "info");
        assert_eq!(map_severity(4), "hint");
        assert_eq!(map_severity(99), "info");

        assert_eq!(map_completion_kind(2), "method");
        assert_eq!(map_completion_kind(3), "function");
        assert_eq!(map_completion_kind(7), "class");
        assert_eq!(map_completion_kind(14), "keyword");
        assert_eq!(map_completion_kind(15), "snippet");
        assert_eq!(map_completion_kind(999), "text");
    }

    #[test]
    fn extracts_markup_text_across_all_lsp_hover_shapes() {
        assert_eq!(extract_markup_text(&json!("plain hover")).as_deref(), Some("plain hover"));
        assert_eq!(
            extract_markup_text(&json!({"kind": "markdown", "value": "**fn** foo()"})).as_deref(),
            Some("**fn** foo()")
        );
        assert_eq!(
            extract_markup_text(&json!({"language": "rust", "value": "fn main()"})).as_deref(),
            Some("fn main()")
        );
        let arr = extract_markup_text(&json!(["part 1", {"value": "part 2"}])).unwrap();
        assert!(arr.contains("part 1") && arr.contains("part 2"));
        assert!(extract_markup_text(&json!(null)).is_none());
        assert!(extract_markup_text(&json!("   ")).is_none());
    }

    #[test]
    fn parses_diagnostics_and_location_and_location_link_values() {
        let diag_params = json!({
            "uri": "file:///tmp/app.ts",
            "diagnostics": [
                {
                    "range": { "start": { "line": 2, "character": 4 }, "end": { "line": 2, "character": 10 } },
                    "severity": 1,
                    "code": 2304,
                    "source": "ts",
                    "message": "Cannot find name 'foo'."
                },
                {
                    "range": { "start": { "line": 5, "character": 0 }, "end": { "line": 5, "character": 3 } },
                    "severity": 2,
                    "code": "W01",
                    "message": "Unused var"
                }
            ]
        });
        let ev = parse_diagnostics(&diag_params).expect("diagnostics");
        assert_eq!(ev.file_path, "/tmp/app.ts");
        assert_eq!(ev.diagnostics.len(), 2);
        assert_eq!(ev.diagnostics[0].severity, "error");
        assert_eq!(ev.diagnostics[0].code.as_deref(), Some("2304"));
        assert_eq!(ev.diagnostics[1].severity, "warning");
        assert_eq!(ev.diagnostics[1].code.as_deref(), Some("W01"));
        assert!(parse_diagnostics(&json!({})).is_none());

        let loc = parse_location_value(&json!({
            "uri": "file:///tmp/def.rs",
            "range": { "start": { "line": 10, "character": 2 }, "end": { "line": 10, "character": 8 } }
        })).expect("Location");
        assert_eq!(loc.file_path, "/tmp/def.rs");
        assert_eq!(loc.line, 11);
        assert_eq!(loc.column, 3);

        let link = parse_location_value(&json!({
            "targetUri": "file:///tmp/link.rs",
            "targetSelectionRange": { "start": { "line": 3, "character": 1 }, "end": { "line": 3, "character": 6 } }
        })).expect("LocationLink");
        assert_eq!(link.file_path, "/tmp/link.rs");
        assert_eq!(link.line, 4);
    }

    #[test]
    fn handles_malformed_lsp_frames_and_unopened_manager_calls() {
        let mut empty = std::io::Cursor::new(Vec::<u8>::new());
        assert!(read_lsp_frame(&mut empty).is_none());

        let mut truncated = std::io::Cursor::new(b"Content-Length: 50\r\n\r\n{\"a\":1}".to_vec());
        assert!(read_lsp_frame(&mut truncated).is_none());

        let mgr = LspManager::new();
        assert!(mgr.list_statuses().is_empty());
        assert!(mgr.did_change(Path::new("/tmp/unopened.rs"), "fn a() {}").is_ok());
        assert!(mgr.did_save(Path::new("/tmp/unopened.rs"), "fn a() {}").is_ok());
        assert!(mgr.did_close(Path::new("/tmp/unopened.rs")).is_ok());
        mgr.restart_language("rust");
        mgr.shutdown_all();
    }

}
