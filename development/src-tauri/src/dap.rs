use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use crate::extensions::{
    collect_installed_toolchain_bins, collect_installed_toolchain_env, default_toolchains_root,
};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapAdapterInfo {
    pub id: String,
    pub label: String,
    pub languages: Vec<String>,
    pub command: String,
    pub args: Vec<String>,
    pub available: bool,
    pub version: Option<String>,
    pub install_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapBreakpointInput {
    pub line: u32,
    pub condition: Option<String>,
    pub hit_condition: Option<String>,
    pub log_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapBreakpointResult {
    pub line: u32,
    pub verified: bool,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapFileBreakpoints {
    pub path: String,
    pub breakpoints: Vec<DapBreakpointInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapStartResponse {
    pub session_id: String,
    pub adapter_id: String,
    pub adapter_label: String,
    pub capabilities: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapStackFrame {
    pub id: u64,
    pub name: String,
    pub source_path: Option<String>,
    pub source_name: Option<String>,
    pub line: u32,
    pub column: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapVariable {
    pub name: String,
    pub value: String,
    pub var_type: Option<String>,
    pub variables_reference: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapScope {
    pub name: String,
    pub variables_reference: u64,
    pub expensive: bool,
    pub variables: Vec<DapVariable>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapThread {
    pub id: u64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapStateSnapshot {
    pub thread_id: u64,
    pub threads: Vec<DapThread>,
    pub frames: Vec<DapStackFrame>,
    pub scopes: Vec<DapScope>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapEvaluateResult {
    pub result: String,
    pub var_type: Option<String>,
    pub variables_reference: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DapFrontendEvent {
    pub session_id: String,
    pub event: String,
    pub body: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapLaunchConfig {
    pub name: String,
    #[serde(rename = "type")]
    pub adapter_type: String,
    pub request: String,
    #[serde(default)]
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub console: Option<String>,
    #[serde(default)]
    pub stop_on_entry: bool,
    pub pre_launch_task: Option<String>,
    pub host: Option<String>,
    pub port: Option<u16>,
    pub process_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapDisassembledInstruction {
    pub address: String,
    pub instruction: String,
    pub symbol: Option<String>,
    pub line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapMemoryReadResult {
    pub address: String,
    pub hex_rows: Vec<String>,
    pub ascii_rows: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapLaunchConfigState {
    pub exists: bool,
    pub path: String,
    pub configurations: Vec<DapLaunchConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DapInstallResult {
    pub adapter_id: String,
    pub success: bool,
    pub message: String,
    pub adapters: Vec<DapAdapterInfo>,
}

pub fn default_launch_configurations() -> Vec<DapLaunchConfig> {
    vec![
        DapLaunchConfig {
            name: "Python: Current File (Integrated Terminal)".into(),
            adapter_type: "python".into(),
            request: "launch".into(),
            program: "${file}".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: Some("integratedTerminal".into()),
            stop_on_entry: false,
            pre_launch_task: None,
            host: None,
            port: None,
            process_id: None,
        },
        DapLaunchConfig {
            name: "Python: Current File (Internal Console)".into(),
            adapter_type: "python".into(),
            request: "launch".into(),
            program: "${file}".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: Some("internalConsole".into()),
            stop_on_entry: false,
            pre_launch_task: None,
            host: None,
            port: None,
            process_id: None,
        },
        DapLaunchConfig {
            name: "Python: Attach to Port (127.0.0.1:5678)".into(),
            adapter_type: "python".into(),
            request: "attach".into(),
            program: "".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: None,
            stop_on_entry: false,
            pre_launch_task: None,
            host: Some("127.0.0.1".into()),
            port: Some(5678),
            process_id: None,
        },
        DapLaunchConfig {
            name: "Node.js / TypeScript: Current File".into(),
            adapter_type: "node".into(),
            request: "launch".into(),
            program: "${file}".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: Some("integratedTerminal".into()),
            stop_on_entry: false,
            pre_launch_task: None,
            host: None,
            port: None,
            process_id: None,
        },
        DapLaunchConfig {
            name: "C / C++ / Rust: Debug Binary (GDB/LLDB)".into(),
            adapter_type: "cpp".into(),
            request: "launch".into(),
            program: "${file}".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: Some("integratedTerminal".into()),
            stop_on_entry: false,
            pre_launch_task: None,
            host: None,
            port: None,
            process_id: None,
        },
        DapLaunchConfig {
            name: "Java: Current File (JDWP / JDB)".into(),
            adapter_type: "java".into(),
            request: "launch".into(),
            program: "${file}".into(),
            args: vec![],
            cwd: Some("${workspaceFolder}".into()),
            env: HashMap::new(),
            console: Some("integratedTerminal".into()),
            stop_on_entry: false,
            pre_launch_task: None,
            host: None,
            port: None,
            process_id: None,
        },
    ]
}

pub fn load_launch_configs(workspace_root: &Path) -> DapLaunchConfigState {
    let launch_path = workspace_root.join(".buz").join("launch.json");
    let path_str = launch_path.to_string_lossy().into_owned();
    if let Ok(raw) = std::fs::read_to_string(&launch_path) {
        if let Ok(parsed) = serde_json::from_str::<Value>(&raw) {
            if let Some(cfgs_val) = parsed.get("configurations") {
                if let Ok(mut cfgs) = serde_json::from_value::<Vec<DapLaunchConfig>>(cfgs_val.clone()) {
                    if !cfgs.is_empty() {
                        // Ensure newly added built-in adapter types (e.g. java) appear in existing workspaces
                        if !cfgs.iter().any(|c| c.adapter_type.eq_ignore_ascii_case("java")) {
                            if let Some(java_default) = default_launch_configurations()
                                .into_iter()
                                .find(|c| c.adapter_type.eq_ignore_ascii_case("java"))
                            {
                                cfgs.push(java_default);
                            }
                        }
                        return DapLaunchConfigState {
                            exists: true,
                            path: path_str,
                            configurations: cfgs,
                        };
                    }
                }
            }
        }
    }
    DapLaunchConfigState {
        exists: launch_path.exists(),
        path: path_str,
        configurations: default_launch_configurations(),
    }
}

pub fn init_launch_json(workspace_root: &Path) -> Result<DapLaunchConfigState, String> {
    let buz_dir = workspace_root.join(".buz");
    std::fs::create_dir_all(&buz_dir)
        .map_err(|e| format!("Failed creating .buz directory: {e}"))?;
    let launch_path = buz_dir.join("launch.json");
    if !launch_path.exists() {
        let doc = json!({
            "version": "1.0.0",
            "configurations": default_launch_configurations(),
        });
        let pretty = serde_json::to_string_pretty(&doc)
            .map_err(|e| format!("Failed formatting launch.json: {e}"))?;
        std::fs::write(&launch_path, pretty)
            .map_err(|e| format!("Failed writing launch.json: {e}"))?;
    }
    Ok(load_launch_configs(workspace_root))
}

pub fn install_dap_adapter(adapter_id: &str) -> DapInstallResult {
    if adapter_id != "debugpy" {
        return DapInstallResult {
            adapter_id: adapter_id.to_string(),
            success: false,
            message: format!("Automatic installation is currently supported for debugpy. Please install '{adapter_id}' via your system package manager."),
            adapters: discover_dap_adapters(),
        };
    }

    let py_cmd = if probe_command("python", &["--version"]).is_some() {
        "python"
    } else if probe_command("python3", &["--version"]).is_some() {
        "python3"
    } else {
        return DapInstallResult {
            adapter_id: adapter_id.to_string(),
            success: false,
            message: "Python was not found on PATH. Install Python 3 first, then retry.".into(),
            adapters: discover_dap_adapters(),
        };
    };

    let resolved_py = resolve_dap_executable(py_cmd);
    let mut cmd = Command::new(&resolved_py);
    apply_live_dap_env(&mut cmd);
    cmd.args(["-m", "pip", "install", "--user", "debugpy"])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    match cmd.output() {
        Ok(out) if out.status.success() => DapInstallResult {
            adapter_id: adapter_id.to_string(),
            success: true,
            message: "debugpy installed successfully.".into(),
            adapters: discover_dap_adapters(),
        },
        Ok(out) => {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let detail = if !err.is_empty() { err } else { stdout };
            DapInstallResult {
                adapter_id: adapter_id.to_string(),
                success: false,
                message: format!("pip install debugpy failed: {}", detail.lines().last().unwrap_or("unknown error")),
                adapters: discover_dap_adapters(),
            }
        }
        Err(e) => DapInstallResult {
            adapter_id: adapter_id.to_string(),
            success: false,
            message: format!("Failed to invoke pip: {e}"),
            adapters: discover_dap_adapters(),
        },
    }
}


/// Encode a DAP JSON message with standard `Content-Length` wire framing.
pub fn encode_dap_message(payload: &Value) -> Result<Vec<u8>, String> {
    let body = serde_json::to_vec(payload).map_err(|e| format!("DAP serialize error: {e}"))?;
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut out = Vec::with_capacity(header.len() + body.len());
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(&body);
    Ok(out)
}

/// Read one `Content-Length`-framed DAP JSON message from any buffered reader.
pub fn read_dap_message<R: BufRead>(reader: &mut R) -> Result<Option<Value>, String> {
    let mut content_length: Option<usize> = None;
    let mut line = String::new();

    loop {
        line.clear();
        let bytes = reader
            .read_line(&mut line)
            .map_err(|e| format!("DAP header read error: {e}"))?;
        if bytes == 0 {
            return Ok(None);
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if content_length.is_some() {
                break;
            }
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("Content-Length:") {
            let parsed = rest
                .trim()
                .parse::<usize>()
                .map_err(|e| format!("Invalid Content-Length header: {e}"))?;
            content_length = Some(parsed);
        }
    }

    let len = content_length.ok_or_else(|| "Missing Content-Length header".to_string())?;
    let mut buf = vec![0u8; len];
    reader
        .read_exact(&mut buf)
        .map_err(|e| format!("DAP body read error: {e}"))?;

    let value: Value =
        serde_json::from_slice(&buf).map_err(|e| format!("DAP JSON parse error: {e}"))?;
    Ok(Some(value))
}

struct DapSession {
    stdin: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Option<Child>>,
    seq: AtomicU64,
    pending: Mutex<HashMap<u64, mpsc::Sender<Value>>>,
}

impl DapSession {
    fn send_request_async(
        &self,
        command: &str,
        arguments: Value,
    ) -> Result<(u64, mpsc::Receiver<Value>), String> {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "seq": seq,
            "type": "request",
            "command": command,
            "arguments": arguments,
        });
        let wire = encode_dap_message(&req)?;

        let (tx, rx) = mpsc::channel();
        {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| "DAP pending lock poisoned".to_string())?;
            map.insert(seq, tx);
        }

        {
            let mut stdin = self
                .stdin
                .lock()
                .map_err(|_| "DAP stdin lock poisoned".to_string())?;
            stdin
                .write_all(&wire)
                .and_then(|_| stdin.flush())
                .map_err(|e| format!("Failed writing DAP request '{command}': {e}"))?;
        }

        Ok((seq, rx))
    }

    fn wait_response(
        &self,
        seq: u64,
        command: &str,
        rx: mpsc::Receiver<Value>,
    ) -> Result<Value, String> {
        match rx.recv_timeout(Duration::from_secs(15)) {
            Ok(resp) => {
                let success = resp.get("success").and_then(|v| v.as_bool()).unwrap_or(false);
                if success {
                    Ok(resp.get("body").cloned().unwrap_or_else(|| json!({})))
                } else {
                    let msg = resp
                        .get("message")
                        .and_then(|v| v.as_str())
                        .unwrap_or("DAP request failed");
                    Err(format!("DAP '{command}' error: {msg}"))
                }
            }
            Err(_) => {
                if let Ok(mut map) = self.pending.lock() {
                    map.remove(&seq);
                }
                Err(format!("Timed out waiting for DAP response to '{command}'"))
            }
        }
    }

    fn send_request(&self, command: &str, arguments: Value) -> Result<Value, String> {
        let (seq, rx) = self.send_request_async(command, arguments)?;
        self.wait_response(seq, command, rx)
    }

    fn send_response(&self, request_seq: u64, command: &str, success: bool, body: Value) {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let resp = json!({
            "seq": seq,
            "type": "response",
            "request_seq": request_seq,
            "success": success,
            "command": command,
            "body": body,
        });
        if let Ok(wire) = encode_dap_message(&resp) {
            if let Ok(mut stdin) = self.stdin.lock() {
                let _ = stdin.write_all(&wire).and_then(|_| stdin.flush());
            }
        }
    }

    fn kill(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(ref mut child) = *guard {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

#[derive(Clone, Default)]
pub struct DapManager {
    sessions: Arc<Mutex<HashMap<String, Arc<DapSession>>>>,
    next_session_num: Arc<AtomicU64>,
}

#[cfg(target_os = "windows")]
fn read_windows_registry_path(key: &str) -> Vec<PathBuf> {
    use std::os::windows::process::CommandExt;
    let mut out_dirs = Vec::new();
    let output = Command::new("reg")
        .args(["query", key, "/v", "Path"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .output();
    let Ok(out) = output else {
        return out_dirs;
    };
    if !out.status.success() {
        return out_dirs;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.to_ascii_lowercase().starts_with("path") {
            let upper = trimmed.to_ascii_uppercase();
            let raw_val = if let Some(idx) = upper.find("REG_EXPAND_SZ") {
                Some(trimmed[idx + "REG_EXPAND_SZ".len()..].trim())
            } else if let Some(idx) = upper.find("REG_SZ") {
                Some(trimmed[idx + "REG_SZ".len()..].trim())
            } else {
                None
            };
            if let Some(val) = raw_val {
                for entry in val.split(';') {
                    let clean = entry.trim().trim_matches('"');
                    if clean.is_empty() {
                        continue;
                    }
                    let expanded = expand_windows_env_vars(clean);
                    let pb = PathBuf::from(expanded);
                    if pb.is_dir() {
                        out_dirs.push(pb);
                    }
                }
            }
        }
    }
    out_dirs
}

#[cfg(target_os = "windows")]
fn expand_windows_env_vars(input: &str) -> String {
    let mut out = input.to_string();
    for var in ["USERPROFILE", "LOCALAPPDATA", "APPDATA", "ProgramFiles", "ProgramFiles(x86)", "SystemRoot"] {
        let token = format!("%{var}%");
        if out.to_ascii_lowercase().contains(&token.to_ascii_lowercase()) {
            if let Ok(val) = std::env::var(var) {
                // Case-insensitive replace
                let lower = out.to_ascii_lowercase();
                let tok_lower = token.to_ascii_lowercase();
                if let Some(idx) = lower.find(&tok_lower) {
                    out.replace_range(idx..idx + token.len(), &val);
                }
            }
        }
    }
    out
}

#[cfg(target_os = "windows")]
fn discover_standard_windows_python_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut roots = Vec::new();
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        roots.push(PathBuf::from(&local).join("Programs").join("Python"));
        let win_apps = PathBuf::from(&local).join("Microsoft").join("WindowsApps");
        if win_apps.is_dir() {
            dirs.push(win_apps);
        }
    }
    roots.push(PathBuf::from("C:\\"));
    for root in roots {
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.starts_with("python3") && entry.path().is_dir() {
                    let p = entry.path();
                    dirs.push(p.clone());
                    let scripts = p.join("Scripts");
                    if scripts.is_dir() {
                        dirs.push(scripts);
                    }
                }
            }
        }
    }
    dirs
}

fn collect_live_dap_path_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    // 1. Buz IDE Marketplace-installed toolchains (immediate live pickup without restart)
    let tc_bins = collect_installed_toolchain_bins(&default_toolchains_root());
    for bin in tc_bins {
        let scripts = bin.join("Scripts");
        if scripts.is_dir() {
            dirs.push(scripts);
        }
        dirs.push(bin);
    }

    // 2. Windows live Registry PATH + standard Python install dirs
    #[cfg(target_os = "windows")]
    {
        dirs.extend(read_windows_registry_path(r"HKCU\Environment"));
        dirs.extend(read_windows_registry_path(
            r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ));
        dirs.extend(discover_standard_windows_python_dirs());
    }

    // 3. Existing process PATH
    if let Some(existing) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&existing));
    }

    // Deduplicate preserving order
    let mut deduped = Vec::new();
    for d in dirs {
        if !deduped.contains(&d) {
            deduped.push(d);
        }
    }
    deduped
}

fn build_live_dap_path_env() -> Option<OsString> {
    let dirs = collect_live_dap_path_dirs();
    std::env::join_paths(dirs).ok()
}

/// Resolves a bare command (e.g. `python`, `gdb`) against Buz Marketplace toolchains,
/// live Windows Registry PATH, and process PATH so newly installed runtimes work
/// immediately without restarting Buz IDE.
pub(crate) fn resolve_dap_executable(cmd: &str) -> String {
    let p = Path::new(cmd);
    if p.is_absolute() || cmd.contains('/') || cmd.contains('\\') {
        return cmd.to_string();
    }
    let dirs = collect_live_dap_path_dirs();
    #[cfg(target_os = "windows")]
    let candidates = [
        format!("{cmd}.exe"),
        format!("{cmd}.cmd"),
        format!("{cmd}.bat"),
        cmd.to_string(),
    ];
    #[cfg(not(target_os = "windows"))]
    let candidates = [cmd.to_string()];

    for dir in dirs {
        for cand in &candidates {
            let full = dir.join(cand);
            if full.is_file() {
                return full.to_string_lossy().into_owned();
            }
        }
    }
    cmd.to_string()
}

pub(crate) fn apply_live_dap_env(command: &mut Command) {
    if let Some(joined) = build_live_dap_path_env() {
        command.env("PATH", joined);
    }
    for (k, v) in collect_installed_toolchain_env(&default_toolchains_root()) {
        command.env(k, v);
    }
}

fn probe_command(cmd: &str, args: &[&str]) -> Option<String> {
    let resolved = resolve_dap_executable(cmd);
    let mut command = Command::new(&resolved);
    apply_live_dap_env(&mut command);
    command
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let line = if !stdout.is_empty() { stdout } else { stderr };
    Some(line.lines().next().unwrap_or("").to_string())
}

pub fn discover_dap_adapters() -> Vec<DapAdapterInfo> {
    let mut adapters = Vec::new();

    // 1. Python (debugpy)
    let (py_cmd, py_ver) = if let Some(v) = probe_command("python", &["-m", "debugpy", "--version"])
    {
        ("python".to_string(), Some(v))
    } else if let Some(v) = probe_command("python3", &["-m", "debugpy", "--version"]) {
        ("python3".to_string(), Some(v))
    } else {
        ("python".to_string(), None)
    };
    adapters.push(DapAdapterInfo {
        id: "debugpy".into(),
        label: "Python (debugpy)".into(),
        languages: vec!["python".into()],
        command: py_cmd,
        args: vec!["-m".into(), "debugpy.adapter".into()],
        available: py_ver.is_some(),
        version: py_ver,
        install_hint: "pip install debugpy".into(),
    });

    // 2. C / C++ / Rust (GDB 14+ native DAP)
    let gdb_ver = probe_command("gdb", &["--version"]);
    let gdb_args = if cfg!(target_os = "windows") {
        vec![
            "-q".into(),
            "-iex".into(),
            "set charset UTF-8".into(),
            "--interpreter=dap".into(),
        ]
    } else {
        vec!["-q".into(), "--interpreter=dap".into()]
    };
    adapters.push(DapAdapterInfo {
        id: "gdb-dap".into(),
        label: "C / C++ / Rust (GDB DAP)".into(),
        languages: vec!["c".into(), "cpp".into(), "rust".into()],
        command: "gdb".into(),
        args: gdb_args,
        available: gdb_ver.is_some(),
        version: gdb_ver,
        install_hint: "Install GDB 14+ (or MinGW-w64 gdb on Windows)".into(),
    });

    // 3. LLDB-DAP (C / C++ / Rust)
    let lldb_ver = probe_command("lldb-dap", &["--version"]);
    adapters.push(DapAdapterInfo {
        id: "lldb-dap".into(),
        label: "C / C++ / Rust (LLDB-DAP)".into(),
        languages: vec!["c".into(), "cpp".into(), "rust".into()],
        command: "lldb-dap".into(),
        args: vec![],
        available: lldb_ver.is_some(),
        version: lldb_ver,
        install_hint: "Install LLVM / LLDB with lldb-dap".into(),
    });

    // 4. Node.js / TypeScript (js-debug-adapter)
    let js_dbg_ver = probe_command("js-debug-adapter", &["--version"]);
    adapters.push(DapAdapterInfo {
        id: "js-debug".into(),
        label: "JavaScript / TypeScript (js-debug)".into(),
        languages: vec!["javascript".into(), "typescript".into()],
        command: "js-debug-adapter".into(),
        args: vec![],
        available: js_dbg_ver.is_some(),
        version: js_dbg_ver,
        install_hint: "npm install -g @vscode/js-debug (or js-debug-adapter)".into(),
    });

    // 5. Java (JDWP / JDB / java-debug-adapter)
    let java_dap_ver = probe_command("java-debug-adapter", &["--version"]);
    let javac_ver = probe_command("javac", &["-version"]);
    let jdb_ver = probe_command("jdb", &["-version"]);
    let java_available = java_dap_ver.is_some() || (javac_ver.is_some() && jdb_ver.is_some());
    let java_cmd = if java_dap_ver.is_some() {
        "java-debug-adapter".to_string()
    } else {
        "jdb".to_string()
    };
    adapters.push(DapAdapterInfo {
        id: "java-dap".into(),
        label: "Java (JDWP / JDB DAP)".into(),
        languages: vec!["java".into()],
        command: java_cmd,
        args: vec![],
        available: java_available,
        version: java_dap_ver.or(javac_ver).or(jdb_ver),
        install_hint: "Install JDK 17+ (winget install EclipseAdoptium.Temurin.21.JDK)".into(),
    });

    adapters
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainStatus {
    pub id: String,
    pub name: String,
    pub category: String,
    pub tracks: Vec<String>,
    pub available: bool,
    pub version: Option<String>,
    pub install_hint: String,
}

pub fn detect_installed_toolchains() -> Vec<ToolchainStatus> {
    let gcc_ver = probe_command("gcc", &["--version"]);
    let gdb_ver = probe_command("gdb", &["--version"]);
    let py_ver = probe_command("python", &["--version"])
        .or_else(|| probe_command("python3", &["--version"]));
    let debugpy_ver = probe_command("python", &["-m", "debugpy", "--version"])
        .or_else(|| probe_command("python3", &["-m", "debugpy", "--version"]));
    let javac_ver = probe_command("javac", &["-version"]);
    let jdb_ver = probe_command("jdb", &["-version"]);
    let node_ver = probe_command("node", &["--version"]);
    let git_ver = probe_command("git", &["--version"]);

    vec![
        ToolchainStatus {
            id: "gcc".into(),
            name: "GCC / G++ Compiler".into(),
            category: "C / C++".into(),
            tracks: vec!["cpp".into()],
            available: gcc_ver.is_some(),
            version: gcc_ver,
            install_hint: "winget install BrechtSanders.WinLibs.POSIX.UCRT".into(),
        },
        ToolchainStatus {
            id: "gdb".into(),
            name: "GDB Debugger (14+ DAP)".into(),
            category: "C / C++".into(),
            tracks: vec!["cpp".into()],
            available: gdb_ver.is_some(),
            version: gdb_ver,
            install_hint: "Included with WinLibs MinGW-w64 (GCC + GDB)".into(),
        },
        ToolchainStatus {
            id: "python".into(),
            name: "Python 3 Runtime".into(),
            category: "Python".into(),
            tracks: vec!["python".into()],
            available: py_ver.is_some(),
            version: py_ver,
            install_hint: "winget install Python.Python.3.12".into(),
        },
        ToolchainStatus {
            id: "debugpy".into(),
            name: "Python Debugger (debugpy)".into(),
            category: "Python".into(),
            tracks: vec!["python".into()],
            available: debugpy_ver.is_some(),
            version: debugpy_ver,
            install_hint: "pip install debugpy".into(),
        },
        ToolchainStatus {
            id: "jdk".into(),
            name: "Java JDK (javac + jdb)".into(),
            category: "Java".into(),
            tracks: vec!["java".into()],
            available: javac_ver.is_some() && jdb_ver.is_some(),
            version: javac_ver.or(jdb_ver),
            install_hint: "winget install EclipseAdoptium.Temurin.21.JDK".into(),
        },
        ToolchainStatus {
            id: "node".into(),
            name: "Node.js & npm".into(),
            category: "Web / JS / TS".into(),
            tracks: vec!["web".into()],
            available: node_ver.is_some(),
            version: node_ver,
            install_hint: "winget install OpenJS.NodeJS.LTS".into(),
        },
        ToolchainStatus {
            id: "git".into(),
            name: "Git Version Control".into(),
            category: "Core".into(),
            tracks: vec!["cpp".into(), "python".into(), "java".into(), "web".into()],
            available: git_ver.is_some(),
            version: git_ver,
            install_hint: "winget install Git.Git".into(),
        },
    ]
}

fn strip_verbatim_prefix(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    }
}

impl DapManager {
    #[allow(clippy::too_many_arguments)]
    pub fn start_session(
        &self,
        app: AppHandle,
        workspace_root: &Path,
        program: &str,
        language: &str,
        initial_breakpoints: &[DapFileBreakpoints],
        exception_filters: &[String],
        launch_config: Option<&DapLaunchConfig>,
    ) -> Result<DapStartResponse, String> {
        let clean_ws_root = strip_verbatim_prefix(&workspace_root.to_string_lossy());
        let clean_program = strip_verbatim_prefix(program);

        // 0. Execute preLaunchTask (e.g. cargo build / g++ -g) if configured
        if let Some(task_raw) = launch_config.and_then(|c| c.pre_launch_task.as_deref()) {
            let task = task_raw
                .replace("${file}", &clean_program)
                .replace("${workspaceFolder}", &clean_ws_root)
                .trim()
                .to_string();
            if !task.is_empty() {
                let mut tcmd = if cfg!(target_os = "windows") {
                    let mut c = Command::new("cmd");
                    c.args(["/C", &task]);
                    c
                } else {
                    let mut c = Command::new("sh");
                    c.args(["-c", &task]);
                    c
                };
                apply_live_dap_env(&mut tcmd);
                tcmd.current_dir(workspace_root)
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    tcmd.creation_flags(0x08000000);
                }
                let out = tcmd
                    .output()
                    .map_err(|e| format!("preLaunchTask '{task}' failed to start: {e}"))?;
                let stdout_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let stderr_str = String::from_utf8_lossy(&out.stderr).trim().to_string();
                if !stdout_str.is_empty() {
                    let _ = app.emit(
                        "dap:event",
                        DapFrontendEvent {
                            session_id: "prelaunch".into(),
                            event: "output".into(),
                            body: json!({ "category": "stdout", "output": format!("[preLaunchTask] {stdout_str}\n") }),
                        },
                    );
                }
                if !out.status.success() {
                    let detail = if !stderr_str.is_empty() { stderr_str } else { stdout_str };
                    return Err(format!("preLaunchTask '{task}' failed: {detail}"));
                }
            }
        }

        let adapters = discover_dap_adapters();
        let lang_lower = language.to_lowercase();
        let adapter = adapters
            .iter()
            .find(|a| a.available && a.languages.iter().any(|l| l == &lang_lower))
            .ok_or_else(|| {
                let hint = adapters
                    .iter()
                    .find(|a| a.languages.iter().any(|l| l == &lang_lower))
                    .map(|a| a.install_hint.as_str())
                    .unwrap_or("Install a DAP-compatible debug adapter for this language");
                format!("No native DAP adapter found for '{language}'. Hint: {hint}")
            })?;

        let session_num = self.next_session_num.fetch_add(1, Ordering::SeqCst) + 1;
        let session_id = format!("dap-{session_num}");

        // 0b. Auto-compile C/C++ source files BEFORE spawning GDB/LLDB so the binary exists
        // and its debug symbols can be loaded immediately at startup.
        let has_pre_launch_task = launch_config
            .and_then(|c| c.pre_launch_task.as_deref())
            .map(|t| !t.trim().is_empty())
            .unwrap_or(false);
        let mut launch_program = clean_program.clone();
        #[allow(unused_mut)]
        let mut auto_compiled_with_helper = false;
        if !has_pre_launch_task && (adapter.id == "gdb-dap" || adapter.id == "lldb-dap") {
            let lower_prog = clean_program.to_lowercase();
            let compiler_opt = if lower_prog.ends_with(".c") {
                Some("gcc")
            } else if lower_prog.ends_with(".cpp")
                || lower_prog.ends_with(".cc")
                || lower_prog.ends_with(".cxx")
            {
                Some("g++")
            } else {
                None
            };
            if let Some(compiler) = compiler_opt {
                let src_path = Path::new(&clean_program);
                let stem = src_path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("debug_target");
                let bin_dir = workspace_root.join(".buz").join("debug-bin");
                let _ = std::fs::create_dir_all(&bin_dir);
                let bin_name = if cfg!(target_os = "windows") {
                    format!("{stem}.exe")
                } else {
                    stem.to_string()
                };
                let out_bin = strip_verbatim_prefix(&bin_dir.join(bin_name).to_string_lossy());
                let resolved_compiler = resolve_dap_executable(compiler);
                let _ = app.emit(
                    "dap:event",
                    DapFrontendEvent {
                        session_id: session_id.clone(),
                        event: "output".into(),
                        body: json!({
                            "category": "stdout",
                            "output": format!("[Auto-Compile] {compiler} -g -O0 \"{clean_program}\" -o \"{out_bin}\"\n")
                        }),
                    },
                );
                let mut compile_args: Vec<String> = vec![
                    "-g".into(),
                    "-O0".into(),
                    "-finput-charset=UTF-8".into(),
                    "-fexec-charset=UTF-8".into(),
                    clean_program.clone(),
                ];
                #[cfg(target_os = "windows")]
                {
                    // Auto-enable UTF-8 (CP 65001), unbuffered stdout for ConPTY prompts, and optional
                    // wait-for-debugger handshake so GDB DAP can attach to binaries running inside
                    // Buz IDE's Integrated Terminal without popping up an external Windows console.
                    let utf8_helper = bin_dir.join("_buz_utf8_console_init.c");
                    let helper_src = r##"#ifdef _WIN32
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
__attribute__((constructor)) static void _buz_utf8_console_init(void) {
    SetConsoleOutputCP(65001);
    SetConsoleCP(65001);
    setvbuf(stdout, NULL, _IONBF, 0);
    const char *pid_file = getenv("BUZ_DEBUG_PID_FILE");
    if (pid_file && pid_file[0] != '\0') {
        FILE *f = fopen(pid_file, "w");
        if (f) {
            fprintf(f, "%lu", (unsigned long)GetCurrentProcessId());
            fclose(f);
        }
        for (int i = 0; i < 750 && !IsDebuggerPresent(); i++) {
            Sleep(20);
        }
    }
}
#endif
"##;
                    if std::fs::write(&utf8_helper, helper_src).is_ok() {
                        compile_args.push(strip_verbatim_prefix(&utf8_helper.to_string_lossy()));
                        auto_compiled_with_helper = true;
                    }
                }
                compile_args.push("-o".into());
                compile_args.push(out_bin.clone());

                let mut ccmd = Command::new(&resolved_compiler);
                apply_live_dap_env(&mut ccmd);
                ccmd.args(&compile_args)
                    .current_dir(workspace_root)
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    ccmd.creation_flags(0x08000000);
                }
                let out = ccmd.output().map_err(|e| {
                    format!("Auto-compile failed: could not run '{compiler}' ({e}). Ensure GCC/MinGW is installed.")
                })?;
                if !out.status.success() {
                    let stderr_str = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    let stdout_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    let detail = if !stderr_str.is_empty() { stderr_str } else { stdout_str };
                    return Err(format!("Auto-compile failed ({compiler} -g -O0): {detail}"));
                }
                launch_program = out_bin;
            }
        }

        // 0c. Auto-compile Java source files with debug symbols (-g) before starting Java DAP
        let mut java_main_class: Option<String> = None;
        let mut java_class_dir: Option<String> = None;
        if !has_pre_launch_task
            && adapter.id == "java-dap"
            && clean_program.to_lowercase().ends_with(".java")
        {
            let src_path = Path::new(&clean_program);
            let stem = src_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Main");
            let pkg_prefix = std::fs::read_to_string(src_path)
                .ok()
                .and_then(|content| {
                    content.lines().find_map(|line| {
                        let t = line.trim();
                        if let Some(rest) = t.strip_prefix("package ") {
                            let pkg = rest.trim_end_matches(';').trim();
                            if !pkg.is_empty() {
                                return Some(pkg.to_string());
                            }
                        }
                        None
                    })
                });
            let main_cls = match pkg_prefix {
                Some(pkg) => format!("{pkg}.{stem}"),
                None => stem.to_string(),
            };
            let class_dir = workspace_root.join(".buz").join("debug-bin").join("java-classes");
            let _ = std::fs::create_dir_all(&class_dir);
            let class_dir_str = strip_verbatim_prefix(&class_dir.to_string_lossy());
            let resolved_javac = resolve_dap_executable("javac");
            let _ = app.emit(
                "dap:event",
                DapFrontendEvent {
                    session_id: session_id.clone(),
                    event: "output".into(),
                    body: json!({
                        "category": "stdout",
                        "output": format!("[Auto-Compile] javac -g -encoding UTF-8 -d \"{class_dir_str}\" \"{clean_program}\"\n")
                    }),
                },
            );
            let mut jcmd = Command::new(&resolved_javac);
            apply_live_dap_env(&mut jcmd);
            jcmd.args(["-g", "-encoding", "UTF-8", "-d", &class_dir_str, &clean_program])
                .current_dir(workspace_root)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                jcmd.creation_flags(0x08000000);
            }
            let out = jcmd.output().map_err(|e| {
                format!("Java auto-compile failed: could not run 'javac' ({e}). Ensure JDK 17+ is installed.")
            })?;
            if !out.status.success() {
                let stderr_str = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let detail = if !stderr_str.is_empty() { stderr_str } else { stdout_str };
                return Err(format!("Java auto-compile failed (javac -g): {detail}"));
            }
            java_main_class = Some(main_cls);
            java_class_dir = Some(class_dir_str);
        }

        // For GDB on Windows, normalize paths to forward slashes so GDB CLI never treats
        // backslashes like \t in D:\test code\ as escape sequences.
        let gdb_norm = |p: &str| -> String {
            if adapter.id == "gdb-dap" && cfg!(target_os = "windows") {
                p.replace('\\', "/")
            } else {
                p.to_string()
            }
        };
        let norm_launch_program = gdb_norm(&launch_program);
        let is_explicit_attach = launch_config
            .map(|c| c.request.eq_ignore_ascii_case("attach"))
            .unwrap_or(false);
        let resolved_cwd_raw = strip_verbatim_prefix(
            &launch_config
                .and_then(|c| c.cwd.as_deref())
                .map(|c| c.replace("${workspaceFolder}", &clean_ws_root))
                .unwrap_or_else(|| clean_ws_root.clone()),
        );
        let resolved_cwd = gdb_norm(&resolved_cwd_raw);
        let resolved_args = launch_config.map(|c| c.args.clone()).unwrap_or_default();
        let resolved_env = launch_config.map(|c| c.env.clone()).unwrap_or_default();
        let resolved_console = launch_config
            .and_then(|c| c.console.clone())
            .unwrap_or_else(|| "integratedTerminal".into());

        // On Windows, run auto-compiled C/C++ binaries directly inside Buz IDE's Integrated Terminal
        // and attach GDB DAP to the running PID so stdin/stdout (including Arabic RTL) stay inside Buz IDE.
        let mut integrated_terminal_pid: Option<u32> = None;
        if cfg!(target_os = "windows")
            && adapter.id == "gdb-dap"
            && !is_explicit_attach
            && auto_compiled_with_helper
            && !resolved_console.eq_ignore_ascii_case("externalTerminal")
        {
            let bin_dir = workspace_root.join(".buz").join("debug-bin");
            let pid_file = bin_dir.join(format!(".buz-pid-{session_num}.txt"));
            let _ = std::fs::remove_file(&pid_file);
            let pid_file_str = strip_verbatim_prefix(&pid_file.to_string_lossy());

            let mut term_args = vec![launch_program.clone()];
            term_args.extend(resolved_args.clone());
            let mut term_env = resolved_env.clone();
            term_env.insert("BUZ_DEBUG_PID_FILE".into(), pid_file_str);

            let _ = app.emit(
                "dap:event",
                DapFrontendEvent {
                    session_id: session_id.clone(),
                    event: "runInTerminal".into(),
                    body: json!({
                        "kind": "integrated",
                        "title": "Buz Debug Terminal",
                        "cwd": resolved_cwd_raw,
                        "args": term_args,
                        "env": term_env,
                    }),
                },
            );

            // Wait up to 10s for the debug target to start in the Integrated Terminal and write its PID
            for _ in 0..400 {
                if let Ok(contents) = std::fs::read_to_string(&pid_file) {
                    if let Ok(pid) = contents.trim().parse::<u32>() {
                        if pid > 0 {
                            integrated_terminal_pid = Some(pid);
                            break;
                        }
                    }
                }
                thread::sleep(Duration::from_millis(25));
            }
            let _ = std::fs::remove_file(&pid_file);
        }

        let (dap_stdin, dap_reader, dap_child): (
            Box<dyn Write + Send>,
            Box<dyn BufRead + Send>,
            Option<Child>,
        ) = if adapter.id == "java-dap" && adapter.command == "jdb" {
            let (writer_box, tcp_reader) =
                crate::java_dap::start_jdb_dap_bridge(workspace_root.to_path_buf())?;
            (writer_box, Box::new(tcp_reader), None)
        } else {
            let resolved_adapter = resolve_dap_executable(&adapter.command);
            let mut cmd = Command::new(&resolved_adapter);
            apply_live_dap_env(&mut cmd);
            cmd.args(&adapter.args);
            // Only fall back to external console if we are NOT attaching to the Integrated Terminal
            if cfg!(target_os = "windows")
                && adapter.id == "gdb-dap"
                && !is_explicit_attach
                && integrated_terminal_pid.is_none()
            {
                cmd.args(["-iex", "set new-console on"]);
            }
            // Pre-load the executable symbols into GDB before DAP setBreakpoints runs
            if adapter.id == "gdb-dap" && !norm_launch_program.is_empty() {
                cmd.arg(&norm_launch_program);
            }
            cmd.current_dir(workspace_root)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to spawn DAP adapter '{}': {e}", adapter.command))?;

            let stdin = child
                .stdin
                .take()
                .ok_or_else(|| "Failed to capture DAP stdin".to_string())?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to capture DAP stdout".to_string())?;
            if let Some(stderr) = child.stderr.take() {
                let err_sid = session_id.clone();
                let err_app = app.clone();
                thread::spawn(move || {
                    let mut err_reader = BufReader::new(stderr);
                    let mut line = String::new();
                    while let Ok(n) = err_reader.read_line(&mut line) {
                        if n == 0 {
                            break;
                        }
                        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                        if !trimmed.is_empty() {
                            let _ = err_app.emit(
                                "dap:event",
                                DapFrontendEvent {
                                    session_id: err_sid.clone(),
                                    event: "output".into(),
                                    body: json!({ "category": "stderr", "output": format!("{trimmed}\n") }),
                                },
                            );
                        }
                        line.clear();
                    }
                });
            }
            (Box::new(stdin), Box::new(BufReader::new(stdout)), Some(child))
        };

        let session = Arc::new(DapSession {
            stdin: Mutex::new(dap_stdin),
            child: Mutex::new(dap_child),
            seq: AtomicU64::new(1),
            pending: Mutex::new(HashMap::new()),
        });

        // Background DAP stdout frame reader
        let reader_session = Arc::clone(&session);
        let reader_sid = session_id.clone();
        let reader_app = app.clone();
        thread::spawn(move || {
            let mut reader = dap_reader;
            while let Ok(Some(msg)) = read_dap_message(&mut reader) {
                let msg_type = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if msg_type == "response" {
                    if let Some(req_seq) = msg.get("request_seq").and_then(|v| v.as_u64()) {
                        if let Ok(mut pending) = reader_session.pending.lock() {
                            if let Some(tx) = pending.remove(&req_seq) {
                                let _ = tx.send(msg);
                            }
                        }
                    }
                } else if msg_type == "request" {
                    let req_seq = msg.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
                    let cmd_name = msg.get("command").and_then(|v| v.as_str()).unwrap_or("");
                    let args = msg.get("arguments").cloned().unwrap_or_else(|| json!({}));
                    if cmd_name == "runInTerminal" {
                        let _ = reader_app.emit(
                            "dap:event",
                            DapFrontendEvent {
                                session_id: reader_sid.clone(),
                                event: "runInTerminal".into(),
                                body: args,
                            },
                        );
                        reader_session.send_response(req_seq, "runInTerminal", true, json!({}));
                    } else {
                        reader_session.send_response(req_seq, cmd_name, true, json!({}));
                    }
                } else if msg_type == "event" {
                    let event_name = msg
                        .get("event")
                        .and_then(|v| v.as_str())
                        .unwrap_or("unknown")
                        .to_string();
                    let body = msg.get("body").cloned().unwrap_or_else(|| json!({}));
                    let _ = reader_app.emit(
                        "dap:event",
                        DapFrontendEvent {
                            session_id: reader_sid.clone(),
                            event: event_name,
                            body,
                        },
                    );
                }
            }
            let _ = reader_app.emit(
                "dap:event",
                DapFrontendEvent {
                    session_id: reader_sid,
                    event: "terminated".into(),
                    body: json!({}),
                },
            );
        });

        // 1. DAP initialize
        let capabilities = session.send_request(
            "initialize",
            json!({
                "clientID": "buz-ide",
                "clientName": "Buz IDE",
                "adapterID": adapter.id,
                "pathFormat": "path",
                "linesStartAt1": true,
                "columnsStartAt1": true,
                "supportsVariableType": true,
                "supportsRunInTerminalRequest": true,
                "supportsMemoryReferences": true
            }),
        )?;

        // 2. DAP launch/attach (sent asynchronously BEFORE setBreakpoints & configurationDone
        // per DAP spec — GNU GDB 14-18 defers the 'launch'/'attach' response until 'configurationDone' arrives!)
        // If the user has 0 breakpoints set, pause at entry/main so debugging never runs silently or hangs on stdin
        let stop_on_entry = launch_config
            .map(|c| c.stop_on_entry)
            .unwrap_or(false)
            || initial_breakpoints.is_empty();

        let launch_args = if adapter.id == "debugpy" {
            json!({
                "name": launch_config.map(|c| c.name.as_str()).unwrap_or("Buz Python Debug"),
                "type": "python",
                "request": "launch",
                "program": launch_program,
                "args": resolved_args,
                "cwd": resolved_cwd,
                "env": resolved_env,
                "console": resolved_console,
                "justMyCode": true,
                "stopOnEntry": stop_on_entry
            })
        } else if adapter.id == "java-dap" {
            let main_class = java_main_class.unwrap_or_else(|| {
                Path::new(&clean_program)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("Main")
                    .to_string()
            });
            let cp = java_class_dir.unwrap_or_else(|| resolved_cwd.clone());
            json!({
                "name": launch_config.map(|c| c.name.as_str()).unwrap_or("Buz Java Debug"),
                "type": "java",
                "request": "launch",
                "mainClass": main_class,
                "sourceFile": clean_program,
                "classPaths": [cp],
                "sourcePaths": [resolved_cwd],
                "args": resolved_args,
                "cwd": resolved_cwd,
                "env": resolved_env,
                "console": resolved_console,
                "encoding": "UTF-8",
                "stopOnEntry": stop_on_entry
            })
        } else {
            let mut obj = json!({
                "name": launch_config.map(|c| c.name.as_str()).unwrap_or("Buz Native Debug"),
                "request": "launch",
                "program": norm_launch_program,
                "cwd": resolved_cwd,
                "stopAtBeginningOfMainSubprogram": stop_on_entry,
                "stopOnEntry": stop_on_entry
            });
            if !resolved_args.is_empty() {
                obj["args"] = json!(resolved_args);
            }
            if !resolved_env.is_empty() {
                obj["env"] = json!(resolved_env);
            }
            obj
        };
        // Register session BEFORE launch/configurationDone so immediate 'stopped' events
        // emitted right after configurationDone can query stackFrames/scopes via dap_get_state
        {
            let mut map = self
                .sessions
                .lock()
                .map_err(|_| "DAP sessions lock poisoned".to_string())?;
            map.insert(session_id.clone(), Arc::clone(&session));
        }

        let (launch_cmd, launch_seq, launch_rx) = if let Some(pid) = integrated_terminal_pid {
            // Attach GDB DAP directly to the C/C++ process running inside Buz IDE's Integrated Terminal
            let attach_args = json!({
                "program": norm_launch_program,
                "pid": pid,
            });
            let (seq, rx) = session.send_request_async("attach", attach_args)?;
            ("attach", seq, rx)
        } else if is_explicit_attach {
            let host = launch_config
                .and_then(|c| c.host.clone())
                .unwrap_or_else(|| "127.0.0.1".into());
            let port = launch_config.and_then(|c| c.port).unwrap_or(5678);
            let mut attach_args = json!({
                "name": launch_config.map(|c| c.name.as_str()).unwrap_or("Buz Attach"),
                "request": "attach",
                "connect": { "host": host, "port": port },
                "justMyCode": true,
            });
            if let Some(pid) = launch_config.and_then(|c| c.process_id) {
                attach_args["processId"] = json!(pid);
                attach_args["pid"] = json!(pid);
            }
            let (seq, rx) = session.send_request_async("attach", attach_args)?;
            ("attach", seq, rx)
        } else {
            let (seq, rx) = session.send_request_async("launch", launch_args)?;
            ("launch", seq, rx)
        };

        // 3. Set initial breakpoints per file
        for file_bp in initial_breakpoints {
            let clean_bp_path = gdb_norm(&strip_verbatim_prefix(&file_bp.path));
            let bps: Vec<Value> = file_bp
                .breakpoints
                .iter()
                .map(|bp| {
                    let mut obj = json!({ "line": bp.line });
                    if let Some(cond) = &bp.condition {
                        if !cond.trim().is_empty() {
                            obj["condition"] = json!(cond);
                        }
                    }
                    if let Some(hit) = &bp.hit_condition {
                        if !hit.trim().is_empty() {
                            obj["hitCondition"] = json!(hit);
                        }
                    }
                    if let Some(log) = &bp.log_message {
                        if !log.trim().is_empty() {
                            obj["logMessage"] = json!(log);
                        }
                    }
                    obj
                })
                .collect();
            let _ = session.send_request(
                "setBreakpoints",
                json!({
                    "source": { "path": clean_bp_path },
                    "breakpoints": bps,
                }),
            );
        }

        // 3a. When attaching to our Integrated Terminal helper with 0 breakpoints, break at main()
        if integrated_terminal_pid.is_some() && stop_on_entry {
            let _ = session.send_request(
                "setFunctionBreakpoints",
                json!({ "breakpoints": [{ "name": "main" }] }),
            );
        }

        // 3b. Set initial exception breakpoints (raised / uncaught)
        if !exception_filters.is_empty() {
            let _ = session.send_request(
                "setExceptionBreakpoints",
                json!({ "filters": exception_filters }),
            );
        }

        // 4. configurationDone — unblocks GDB/LLDB/debugpy to start execution and reply to launch/attach
        if let Err(err) = session.send_request("configurationDone", json!({})) {
            if let Ok(mut map) = self.sessions.lock() {
                map.remove(&session_id);
            }
            session.kill();
            return Err(err);
        }

        // 5. Now await the launch/attach response; clean up session map if launch failed
        if let Err(err) = session.wait_response(launch_seq, launch_cmd, launch_rx) {
            if let Ok(mut map) = self.sessions.lock() {
                map.remove(&session_id);
            }
            session.kill();
            return Err(err);
        }

        // 6. GDB DAP's configurationDone leaves attached processes paused; resume now so
        // _buz_utf8_console_init exits its wait loop and enters main() inside the Integrated Terminal.
        if integrated_terminal_pid.is_some() {
            let resume_tid = session
                .send_request("threads", json!({}))
                .ok()
                .and_then(|b| {
                    b.get("threads")
                        .and_then(|t| t.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|t| t.get("id"))
                        .and_then(|id| id.as_u64())
                })
                .unwrap_or(1);
            let _ = session.send_request("continue", json!({ "threadId": resume_tid }));
        }

        Ok(DapStartResponse {
            session_id,
            adapter_id: adapter.id.clone(),
            adapter_label: adapter.label.clone(),
            capabilities,
        })
    }

    fn get_session(&self, session_id: &str) -> Result<Arc<DapSession>, String> {
        let map = self
            .sessions
            .lock()
            .map_err(|_| "DAP sessions lock poisoned".to_string())?;
        map.get(session_id)
            .cloned()
            .ok_or_else(|| format!("Unknown DAP session '{session_id}'"))
    }

    pub fn set_breakpoints(
        &self,
        session_id: &str,
        file_path: &str,
        breakpoints: &[DapBreakpointInput],
    ) -> Result<Vec<DapBreakpointResult>, String> {
        let session = self.get_session(session_id)?;
        let bps: Vec<Value> = breakpoints
            .iter()
            .map(|bp| {
                let mut obj = json!({ "line": bp.line });
                if let Some(cond) = &bp.condition {
                    if !cond.trim().is_empty() {
                        obj["condition"] = json!(cond);
                    }
                }
                if let Some(hit) = &bp.hit_condition {
                    if !hit.trim().is_empty() {
                        obj["hitCondition"] = json!(hit);
                    }
                }
                if let Some(log) = &bp.log_message {
                    if !log.trim().is_empty() {
                        obj["logMessage"] = json!(log);
                    }
                }
                obj
            })
            .collect();
        let body = session.send_request(
            "setBreakpoints",
            json!({
                "source": { "path": file_path },
                "breakpoints": bps,
            }),
        )?;

        let out = body
            .get("breakpoints")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .enumerate()
                    .map(|(idx, item)| DapBreakpointResult {
                        line: item
                            .get("line")
                            .and_then(|v| v.as_u64())
                            .map(|v| v as u32)
                            .unwrap_or_else(|| {
                                breakpoints.get(idx).map(|b| b.line).unwrap_or(1)
                            }),
                        verified: item
                            .get("verified")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(true),
                        message: item
                            .get("message")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                    })
                    .collect()
            })
            .unwrap_or_default();

        Ok(out)
    }

    pub fn set_exception_breakpoints(
        &self,
        session_id: &str,
        filters: &[String],
    ) -> Result<(), String> {
        let session = self.get_session(session_id)?;
        let _ = session.send_request(
            "setExceptionBreakpoints",
            json!({ "filters": filters }),
        )?;
        Ok(())
    }

    pub fn control(&self, session_id: &str, action: &str, thread_id: u64) -> Result<(), String> {
        if action == "stop" || action == "terminate" || action == "disconnect" {
            let removed = {
                let mut map = self
                    .sessions
                    .lock()
                    .map_err(|_| "DAP sessions lock poisoned".to_string())?;
                map.remove(session_id)
            };
            if let Some(session) = removed {
                let _ = session.send_request("disconnect", json!({ "terminateDebuggee": true }));
                session.kill();
            }
            return Ok(());
        }

        let session = self.get_session(session_id)?;
        let cmd = match action {
            "continue" => "continue",
            "next" | "stepOver" => "next",
            "stepIn" => "stepIn",
            "stepOut" => "stepOut",
            "pause" => "pause",
            other => return Err(format!("Unsupported DAP control action: {other}")),
        };
        let _ = session.send_request(cmd, json!({ "threadId": thread_id }))?;
        Ok(())
    }

    pub fn get_state(
        &self,
        session_id: &str,
        preferred_thread_id: Option<u64>,
    ) -> Result<DapStateSnapshot, String> {
        let session = self.get_session(session_id)?;
        let threads: Vec<DapThread> = session
            .send_request("threads", json!({}))
            .ok()
            .and_then(|body| {
                body.get("threads").and_then(|v| v.as_array()).map(|arr| {
                    arr.iter()
                        .map(|t| DapThread {
                            id: t.get("id").and_then(|v| v.as_u64()).unwrap_or(1),
                            name: t
                                .get("name")
                                .and_then(|v| v.as_str())
                                .unwrap_or("MainThread")
                                .to_string(),
                        })
                        .collect()
                })
            })
            .unwrap_or_else(|| vec![DapThread { id: 1, name: "MainThread".into() }]);

        let thread_id = preferred_thread_id
            .unwrap_or_else(|| threads.first().map(|t| t.id).unwrap_or(1));

        let stack_body = session.send_request(
            "stackTrace",
            json!({ "threadId": thread_id, "startFrame": 0, "levels": 20 }),
        )?;

        let frames: Vec<DapStackFrame> = stack_body
            .get("stackFrames")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|f| DapStackFrame {
                        id: f.get("id").and_then(|v| v.as_u64()).unwrap_or(0),
                        name: f
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("<frame>")
                            .to_string(),
                        source_path: f
                            .get("source")
                            .and_then(|s| s.get("path"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                        source_name: f
                            .get("source")
                            .and_then(|s| s.get("name"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                        line: f.get("line").and_then(|v| v.as_u64()).unwrap_or(1) as u32,
                        column: f.get("column").and_then(|v| v.as_u64()).unwrap_or(1) as u32,
                    })
                    .collect()
            })
            .unwrap_or_default();

        let mut scopes = Vec::new();
        if let Some(top_frame) = frames.first() {
            if let Ok(scopes_body) =
                session.send_request("scopes", json!({ "frameId": top_frame.id }))
            {
                if let Some(arr) = scopes_body.get("scopes").and_then(|v| v.as_array()) {
                    for s in arr.iter().take(4) {
                        let var_ref = s
                            .get("variablesReference")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        let expensive = s
                            .get("expensive")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        let mut variables = Vec::new();
                        if var_ref > 0 && !expensive {
                            if let Ok(vars_body) = session.send_request(
                                "variables",
                                json!({ "variablesReference": var_ref }),
                            ) {
                                if let Some(varr) =
                                    vars_body.get("variables").and_then(|v| v.as_array())
                                {
                                    for v in varr.iter().take(60) {
                                        variables.push(DapVariable {
                                            name: v
                                                .get("name")
                                                .and_then(|x| x.as_str())
                                                .unwrap_or("")
                                                .to_string(),
                                            value: v
                                                .get("value")
                                                .and_then(|x| x.as_str())
                                                .unwrap_or("")
                                                .to_string(),
                                            var_type: v
                                                .get("type")
                                                .and_then(|x| x.as_str())
                                                .map(|x| x.to_string()),
                                            variables_reference: v
                                                .get("variablesReference")
                                                .and_then(|x| x.as_u64())
                                                .unwrap_or(0),
                                        });
                                    }
                                }
                            }
                        }
                        scopes.push(DapScope {
                            name: s
                                .get("name")
                                .and_then(|x| x.as_str())
                                .unwrap_or("Locals")
                                .to_string(),
                            variables_reference: var_ref,
                            expensive,
                            variables,
                        });
                    }
                }
            }
        }

        Ok(DapStateSnapshot {
            thread_id,
            threads,
            frames,
            scopes,
        })
    }

    pub fn get_variables(
        &self,
        session_id: &str,
        variables_reference: u64,
    ) -> Result<Vec<DapVariable>, String> {
        let session = self.get_session(session_id)?;
        let body = session.send_request(
            "variables",
            json!({ "variablesReference": variables_reference }),
        )?;
        let vars = body
            .get("variables")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .take(80)
                    .map(|v| DapVariable {
                        name: v
                            .get("name")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string(),
                        value: v
                            .get("value")
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .to_string(),
                        var_type: v
                            .get("type")
                            .and_then(|x| x.as_str())
                            .map(|x| x.to_string()),
                        variables_reference: v
                            .get("variablesReference")
                            .and_then(|x| x.as_u64())
                            .unwrap_or(0),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(vars)
    }

    pub fn set_variable(
        &self,
        session_id: &str,
        variables_reference: u64,
        name: &str,
        value: &str,
    ) -> Result<DapEvaluateResult, String> {
        let session = self.get_session(session_id)?;
        let body = session.send_request(
            "setVariable",
            json!({
                "variablesReference": variables_reference,
                "name": name,
                "value": value,
            }),
        )?;
        Ok(DapEvaluateResult {
            result: body
                .get("value")
                .and_then(|v| v.as_str())
                .unwrap_or(value)
                .to_string(),
            var_type: body
                .get("type")
                .and_then(|v| v.as_str())
                .map(|x| x.to_string()),
            variables_reference: body
                .get("variablesReference")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
        })
    }

    pub fn evaluate(
        &self,
        session_id: &str,
        expression: &str,
        frame_id: Option<u64>,
        context: Option<&str>,
    ) -> Result<DapEvaluateResult, String> {
        let session = self.get_session(session_id)?;
        let mut args = json!({
            "expression": expression,
            "context": context.unwrap_or("watch"),
        });
        if let Some(fid) = frame_id {
            args["frameId"] = json!(fid);
        }
        let body = session.send_request("evaluate", args)?;
        Ok(DapEvaluateResult {
            result: body
                .get("result")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            var_type: body
                .get("type")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            variables_reference: body
                .get("variablesReference")
                .and_then(|v| v.as_u64())
                .unwrap_or(0),
        })
    }

    pub fn disassemble(
        &self,
        session_id: &str,
        memory_reference: &str,
        instruction_count: u32,
    ) -> Result<Vec<DapDisassembledInstruction>, String> {
        let session = self.get_session(session_id)?;
        let body = session.send_request(
            "disassemble",
            json!({
                "memoryReference": memory_reference,
                "instructionOffset": 0,
                "instructionCount": instruction_count.clamp(1, 64),
                "resolveSymbols": true,
            }),
        )?;
        let list = body
            .get("instructions")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(|ins| DapDisassembledInstruction {
                        address: ins
                            .get("address")
                            .and_then(|v| v.as_str())
                            .unwrap_or("0x0")
                            .to_string(),
                        instruction: ins
                            .get("instruction")
                            .and_then(|v| v.as_str())
                            .unwrap_or("nop")
                            .to_string(),
                        symbol: ins
                            .get("symbol")
                            .and_then(|v| v.as_str())
                            .map(|x| x.to_string()),
                        line: ins.get("line").and_then(|v| v.as_u64()).map(|n| n as u32),
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(list)
    }

    pub fn read_memory(
        &self,
        session_id: &str,
        memory_reference: &str,
        count: u32,
    ) -> Result<DapMemoryReadResult, String> {
        let session = self.get_session(session_id)?;
        let body = session.send_request(
            "readMemory",
            json!({
                "memoryReference": memory_reference,
                "offset": 0,
                "count": count.clamp(8, 256),
            }),
        )?;
        let addr = body
            .get("address")
            .and_then(|v| v.as_str())
            .unwrap_or(memory_reference)
            .to_string();
        let data_b64 = body.get("data").and_then(|v| v.as_str()).unwrap_or("");
        let bytes = decode_base64_simple(data_b64);
        let mut hex_rows = Vec::new();
        let mut ascii_rows = Vec::new();
        for chunk in bytes.chunks(8) {
            let hex = chunk
                .iter()
                .map(|b| format!("{b:02X}"))
                .collect::<Vec<_>>()
                .join(" ");
            let ascii: String = chunk
                .iter()
                .map(|&b| if (0x20..=0x7e).contains(&b) { b as char } else { '.' })
                .collect();
            hex_rows.push(hex);
            ascii_rows.push(ascii);
        }
        Ok(DapMemoryReadResult {
            address: addr,
            hex_rows,
            ascii_rows,
        })
    }
}

fn decode_base64_simple(input: &str) -> Vec<u8> {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut rev = [255u8; 256];
    for (i, &c) in TABLE.iter().enumerate() {
        rev[c as usize] = i as u8;
    }
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        if b == b'=' {
            break;
        }
        let val = rev[b as usize];
        if val == 255 {
            continue;
        }
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn round_trips_dap_content_length_framing() {
        let msg = json!({
            "seq": 1,
            "type": "request",
            "command": "initialize",
            "arguments": { "clientID": "buz-ide" }
        });
        let encoded = encode_dap_message(&msg).expect("encode");
        let text = String::from_utf8_lossy(&encoded);
        assert!(text.starts_with("Content-Length: "));
        assert!(text.contains("\r\n\r\n"));

        let mut cursor = Cursor::new(encoded);
        let decoded = read_dap_message(&mut cursor)
            .expect("decode")
            .expect("some message");
        assert_eq!(decoded["command"], "initialize");
        assert_eq!(decoded["arguments"]["clientID"], "buz-ide");
    }

    #[test]
    fn reads_back_to_back_dap_messages() {
        let m1 = encode_dap_message(&json!({"type":"event","event":"initialized"})).unwrap();
        let m2 = encode_dap_message(&json!({"type":"event","event":"stopped","body":{"reason":"breakpoint"}})).unwrap();
        let mut combined = Vec::new();
        combined.extend_from_slice(&m1);
        combined.extend_from_slice(&m2);

        let mut cursor = Cursor::new(combined);
        let r1 = read_dap_message(&mut cursor).unwrap().unwrap();
        let r2 = read_dap_message(&mut cursor).unwrap().unwrap();
        let r3 = read_dap_message(&mut cursor).unwrap();
        assert_eq!(r1["event"], "initialized");
        assert_eq!(r2["event"], "stopped");
        assert_eq!(r2["body"]["reason"], "breakpoint");
        assert!(r3.is_none());
    }

    #[test]
    fn loads_initializes_and_handles_corrupt_launch_json() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();

        // Missing launch.json falls back to defaults
        let missing = load_launch_configs(root);
        assert!(!missing.exists);
        assert!(!missing.configurations.is_empty());

        // init_launch_json creates .buz/launch.json
        let created = init_launch_json(root).expect("init launch.json");
        assert!(created.exists);
        assert!(root.join(".buz/launch.json").is_file());
        assert!(!created.configurations.is_empty());

        // Re-loading reads persisted configs
        let reloaded = load_launch_configs(root);
        assert!(reloaded.exists);
        assert_eq!(reloaded.configurations.len(), created.configurations.len());

        // Corrupt JSON degrades gracefully by falling back to defaults
        std::fs::write(root.join(".buz/launch.json"), "{broken json").unwrap();
        let corrupt = load_launch_configs(root);
        assert!(corrupt.exists);
        assert!(!corrupt.configurations.is_empty());
    }

    #[test]
    fn decodes_base64_and_strips_verbatim_prefixes() {
        assert_eq!(decode_base64_simple(""), Vec::<u8>::new());
        assert_eq!(decode_base64_simple("SGVsbG8="), b"Hello");
        assert_eq!(decode_base64_simple("QnV6\nIElERQ=="), b"Buz IDE");

        assert_eq!(strip_verbatim_prefix(r"\\?\C:\Users\dev\app.c"), r"C:\Users\dev\app.c");
        assert_eq!(strip_verbatim_prefix("/tmp/main.py"), "/tmp/main.py");
    }

    #[test]
    fn rejects_malformed_dap_frames_cleanly() {
        let mut empty = Cursor::new(Vec::<u8>::new());
        assert!(read_dap_message(&mut empty).unwrap().is_none());

        let mut bad_json = Cursor::new(b"Content-Length: 5\r\n\r\n{bad!".to_vec());
        assert!(read_dap_message(&mut bad_json).is_err());

        let mut no_len = Cursor::new(b"X-Header: 1\r\n\r\n{}".to_vec());
        assert!(read_dap_message(&mut no_len).unwrap().is_none());

        let mut bad_len = Cursor::new(b"Content-Length: nope\r\n\r\n{}".to_vec());
        assert!(read_dap_message(&mut bad_len).is_err());
    }

    #[test]
    fn dap_manager_returns_clean_errors_for_unknown_session_ids() {
        let mgr = DapManager::default();
        assert!(mgr.control("missing-id", "continue", 1).is_err());
        assert!(mgr.get_state("missing-id", None).is_err());
        assert!(mgr.get_variables("missing-id", 1).is_err());
        assert!(mgr.set_variable("missing-id", 1, "x", "42").is_err());
        assert!(mgr.evaluate("missing-id", "1+1", None, None).is_err());
        assert!(mgr.disassemble("missing-id", "0x1000", 4).is_err());
        assert!(mgr.read_memory("missing-id", "0x1000", 16).is_err());
        let bp = DapBreakpointInput {
            line: 10,
            condition: None,
            hit_condition: None,
            log_message: None,
        };
        assert!(mgr.set_breakpoints("missing-id", "main.py", &[bp]).is_err());
        assert!(mgr.set_exception_breakpoints("missing-id", &["uncaught".into()]).is_err());
    }

}
