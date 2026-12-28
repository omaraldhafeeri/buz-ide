use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::dap::{apply_live_dap_env, encode_dap_message, read_dap_message, resolve_dap_executable};

/// Shared synchronization state between the DAP request loop and the JDB stdout reader thread.
struct JdbReaderSync {
    /// When a synchronous JDB query (`where`, `locals`, `print`, `stop at`, etc.) is in flight,
    /// the reader thread collects lines into `buf` and delivers them once a JDB prompt arrives.
    pending: Option<(Vec<String>, mpsc::Sender<Vec<String>>)>,
}

/// Start an in-process loopback DAP server backed by JDK's `java` (JDWP) + `jdb`.
/// Returns `(client_write, client_read)` streams that plug directly into `DapSession`.
pub fn start_jdb_dap_bridge(
    workspace_root: PathBuf,
) -> Result<(Box<dyn Write + Send>, BufReader<TcpStream>), String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed binding local Java DAP loopback port: {e}"))?;
    let addr = listener
        .local_addr()
        .map_err(|e| format!("Failed reading Java DAP loopback address: {e}"))?;

    let server_handle = thread::spawn(move || {
        if let Ok((stream, _)) = listener.accept() {
            let _ = stream.set_nodelay(true);
            run_java_dap_server(stream, workspace_root);
        }
    });
    let _ = server_handle;

    let client = TcpStream::connect(addr)
        .map_err(|e| format!("Failed connecting to local Java DAP bridge: {e}"))?;
    let _ = client.set_nodelay(true);
    let client_read = client
        .try_clone()
        .map_err(|e| format!("Failed cloning Java DAP client stream: {e}"))?;
    Ok((Box::new(client), BufReader::new(client_read)))
}

struct DapWriter {
    stream: Mutex<TcpStream>,
    seq: AtomicU64,
}

impl DapWriter {
    fn new(stream: TcpStream) -> Self {
        Self {
            stream: Mutex::new(stream),
            seq: AtomicU64::new(1),
        }
    }

    fn send_raw(&self, payload: &Value) {
        if let Ok(wire) = encode_dap_message(payload) {
            if let Ok(mut guard) = self.stream.lock() {
                let _ = guard.write_all(&wire);
                let _ = guard.flush();
            }
        }
    }

    fn send_response(&self, req_seq: u64, command: &str, success: bool, body: Value, message: Option<&str>) {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let mut resp = json!({
            "seq": seq,
            "type": "response",
            "request_seq": req_seq,
            "success": success,
            "command": command,
            "body": body,
        });
        if let Some(msg) = message {
            resp["message"] = Value::String(msg.to_string());
        }
        self.send_raw(&resp);
    }

    fn send_event(&self, event: &str, body: Value) {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let ev = json!({
            "seq": seq,
            "type": "event",
            "event": event,
            "body": body,
        });
        self.send_raw(&ev);
    }

    fn send_reverse_request(&self, command: &str, arguments: Value) {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst);
        let req = json!({
            "seq": seq,
            "type": "request",
            "command": command,
            "arguments": arguments,
        });
        self.send_raw(&req);
    }

    fn send_output(&self, category: &str, text: &str) {
        self.send_event(
            "output",
            json!({
                "category": category,
                "output": text,
            }),
        );
    }
}

struct JdbController {
    stdin: ChildStdin,
    child: Child,
    sync: Arc<Mutex<JdbReaderSync>>,
    current_thread_name: Arc<Mutex<String>>,
    /// Maps normalized class name (e.g. "Main" or "com.foo.Main") -> active breakpoint lines
    breakpoints_by_class: HashMap<String, HashSet<u64>>,
    /// Maps simple filename (e.g. "Main.java") -> full path on disk
    source_files: HashMap<String, String>,
    workspace_root: PathBuf,
    internal_java_child: Option<Child>,
    stop_on_entry: bool,
    main_class: String,
    launched_run: bool,
}

impl JdbController {
    fn send_command_no_wait(&mut self, cmd: &str) -> Result<(), String> {
        let line = format!("{cmd}\n");
        self.stdin
            .write_all(line.as_bytes())
            .and_then(|_| self.stdin.flush())
            .map_err(|e| format!("Failed writing to jdb stdin: {e}"))
    }

    fn send_command_wait(&mut self, cmd: &str, timeout: Duration) -> Result<Vec<String>, String> {
        let (tx, rx) = mpsc::channel();
        {
            let mut guard = self.sync.lock().map_err(|_| "JDB sync lock poisoned".to_string())?;
            guard.pending = Some((Vec::new(), tx));
        }
        if let Err(e) = self.send_command_no_wait(cmd) {
            if let Ok(mut guard) = self.sync.lock() {
                guard.pending = None;
            }
            return Err(e);
        }
        match rx.recv_timeout(timeout) {
            Ok(lines) => Ok(lines),
            Err(_) => {
                // Return whatever was collected so far rather than failing hard on prompt quirks
                let partial = if let Ok(mut guard) = self.sync.lock() {
                    guard.pending.take().map(|(buf, _)| buf).unwrap_or_default()
                } else {
                    Vec::new()
                };
                Ok(partial)
            }
        }
    }

    fn resolve_source_path(&self, file_name: &str) -> String {
        if let Some(exact) = self.source_files.get(file_name) {
            return exact.clone();
        }
        let lower = file_name.to_lowercase();
        for (k, v) in &self.source_files {
            if k.to_lowercase() == lower {
                return v.clone();
            }
        }
        // Check workspace root directly
        let direct = self.workspace_root.join(file_name);
        if direct.exists() {
            return direct.to_string_lossy().into_owned();
        }
        // Shallow search inside workspace (up to 4 levels deep)
        if let Some(found) = find_file_in_workspace(&self.workspace_root, file_name, 4) {
            return found.to_string_lossy().into_owned();
        }
        file_name.to_string()
    }

    fn shutdown(&mut self) {
        let _ = self.send_command_no_wait("exit");
        thread::sleep(Duration::from_millis(80));
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(mut jchild) = self.internal_java_child.take() {
            let _ = jchild.kill();
            let _ = jchild.wait();
        }
    }
}

fn find_file_in_workspace(dir: &Path, target_name: &str, depth: usize) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if path.is_file() && name.eq_ignore_ascii_case(target_name) {
                return Some(path);
            }
            if path.is_dir()
                && !matches!(name, ".git" | ".buz" | "node_modules" | "target" | "build" | "out")
            {
                if let Some(found) = find_file_in_workspace(&path, target_name, depth - 1) {
                    return Some(found);
                }
            }
        }
    }
    None
}

pub fn derive_java_class_name(source_path: &str, fallback: &str) -> String {
    let p = Path::new(source_path);
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback);
    let pkg = std::fs::read_to_string(p).ok().and_then(|content| {
        content.lines().find_map(|line| {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("package ") {
                let name = rest.trim_end_matches(';').trim();
                if !name.is_empty() {
                    return Some(name.to_string());
                }
            }
            None
        })
    });
    match pkg {
        Some(pkg_name) => format!("{pkg_name}.{stem}"),
        None => stem.to_string(),
    }
}

/// Detect whether a trailing non-newline buffer from `jdb` stdout ends with a JDB prompt:
/// either `> ` (VM running / initializing) or `<thread-name>[<frame>] ` (e.g. `main[1] `).
pub fn is_jdb_prompt(tail: &str) -> Option<Option<String>> {
    let trimmed = tail.trim_start_matches(['\r', '\n']);
    if trimmed == "> " || trimmed == ">" {
        return Some(None);
    }
    // Check `<thread>[<digits>] ` or `<thread>[<digits>]`
    let s = trimmed.trim_end_matches(' ');
    if let Some(open_idx) = s.rfind('[') {
        if s.ends_with(']') && open_idx > 0 {
            let digits = &s[open_idx + 1..s.len() - 1];
            if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                let thread_name = s[..open_idx].trim();
                if !thread_name.is_empty() && !thread_name.contains('\n') {
                    return Some(Some(thread_name.to_string()));
                }
            }
        }
    }
    None
}

/// Parse a JDB stop notification line and return `(reason, thread_name)`.
pub fn parse_jdb_stop_event(line: &str) -> Option<(&'static str, String)> {
    let trimmed = line.trim();
    let reason = if trimmed.starts_with("Breakpoint hit:") {
        "breakpoint"
    } else if trimmed.starts_with("Step completed:") {
        "step"
    } else if trimmed.starts_with("Exception occurred:") {
        "exception"
    } else {
        return None;
    };

    let thread_name = if let Some(idx) = trimmed.find("thread=") {
        let rest = &trimmed[idx + "thread=".len()..];
        let end = rest
            .find('"')
            .or_else(|| rest.find(','))
            .unwrap_or(rest.len());
        let name = rest[..end].trim();
        if name.is_empty() {
            "main".to_string()
        } else {
            name.to_string()
        }
    } else {
        "main".to_string()
    };

    Some((reason, thread_name))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedJavaFrame {
    pub id: u64,
    pub name: String,
    pub file_name: Option<String>,
    pub line: u64,
}

/// Parse lines emitted by JDB `where` command, e.g.:
/// `  [1] Main.main (Main.java:14)`
/// `  [2] java.util.Scanner.next (Scanner.java:1594)`
pub fn parse_jdb_where(lines: &[String]) -> Vec<ParsedJavaFrame> {
    let mut frames = Vec::new();
    for raw in lines {
        let t = raw.trim();
        if !t.starts_with('[') {
            continue;
        }
        let Some(close_bracket) = t.find(']') else {
            continue;
        };
        let Ok(id) = t[1..close_bracket].trim().parse::<u64>() else {
            continue;
        };
        let rest = t[close_bracket + 1..].trim();
        let (method_name, file_name, line) = if let Some(open_paren) = rest.rfind('(') {
            let method = rest[..open_paren].trim().to_string();
            let inside = rest[open_paren + 1..].trim_end_matches(')').trim();
            if let Some(colon) = inside.rfind(':') {
                let fname = inside[..colon].trim().to_string();
                let lno = inside[colon + 1..]
                    .trim()
                    .replace(',', "")
                    .parse::<u64>()
                    .unwrap_or(0);
                (method, if fname.is_empty() { None } else { Some(fname) }, lno)
            } else {
                (method, None, 0)
            }
        } else {
            (rest.to_string(), None, 0)
        };
        frames.push(ParsedJavaFrame {
            id,
            name: method_name,
            file_name,
            line,
        });
    }
    frames
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedJavaVar {
    pub name: String,
    pub value: String,
    pub var_type: String,
}

/// Parse lines emitted by JDB `locals` command.
pub fn parse_jdb_locals(lines: &[String]) -> Vec<ParsedJavaVar> {
    let mut vars = Vec::new();
    for raw in lines {
        let t = raw.trim();
        if t.is_empty()
            || t.starts_with("Method arguments:")
            || t.starts_with("Local variables:")
            || t.starts_with("No local variables")
            || t.starts_with("Local variable information not available")
            || t.starts_with("Internal exception")
        {
            continue;
        }
        if let Some(eq_idx) = t.find(" = ") {
            let name = t[..eq_idx].trim().to_string();
            let value = t[eq_idx + 3..].trim().to_string();
            if !name.is_empty() && !name.contains(' ') {
                let var_type = infer_java_value_type(&value);
                vars.push(ParsedJavaVar {
                    name,
                    value,
                    var_type,
                });
            }
        }
    }
    vars
}

fn infer_java_value_type(value: &str) -> String {
    if value == "null" {
        return "null".into();
    }
    if value == "true" || value == "false" {
        return "boolean".into();
    }
    if value.starts_with('"') && value.ends_with('"') {
        return "String".into();
    }
    if value.starts_with('\'') && value.ends_with('\'') {
        return "char".into();
    }
    if let Some(rest) = value.strip_prefix("instance of ") {
        let cls = rest.split('(').next().unwrap_or(rest).trim();
        return cls.to_string();
    }
    if value.parse::<i64>().is_ok() {
        return "int".into();
    }
    if value.parse::<f64>().is_ok() {
        return "double".into();
    }
    "Object".into()
}

/// Parse lines emitted by JDB `print <expr>` command.
pub fn parse_jdb_print(lines: &[String], expr: &str) -> String {
    for raw in lines {
        let t = raw.trim();
        if t.is_empty() {
            continue;
        }
        if let Some(eq_idx) = t.find(" = ") {
            return t[eq_idx + 3..].trim().to_string();
        }
        if !t.starts_with(expr) {
            return t.to_string();
        }
    }
    lines
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

fn spawn_jdb_with_retry(
    jdb_exe: &str,
    port: u16,
    cwd: &Path,
) -> Result<(Child, ChildStdin, std::process::ChildStdout), String> {
    let deadline = Instant::now() + Duration::from_secs(18);
    let mut last_err = String::from("Timed out waiting for JVM JDWP port to open");
    // Explicitly use SocketAttach on all OSes (on Windows, `jdb -attach` defaults to dt_shmem instead of dt_socket!)
    let connect_arg = format!("com.sun.jdi.SocketAttach:hostname=127.0.0.1,port={port}");

    while Instant::now() < deadline {
        let mut cmd = Command::new(jdb_exe);
        apply_live_dap_env(&mut cmd);
        cmd.args(["-connect", &connect_arg])
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => return Err(format!("Failed spawning jdb ('{jdb_exe}'): {e}")),
        };

        let stdin = child.stdin.take().ok_or_else(|| "jdb stdin unavailable".to_string())?;
        let mut stdout = child.stdout.take().ok_or_else(|| "jdb stdout unavailable".to_string())?;
        let mut stderr_opt = child.stderr.take();

        // Read initial handshake bytes until "Initializing jdb" or EOF/error.
        let mut init_buf = String::new();
        let mut chunk = [0u8; 512];
        let mut connected = false;
        let attempt_start = Instant::now();
        while attempt_start.elapsed() < Duration::from_secs(4) {
            match stdout.read(&mut chunk) {
                Ok(0) => {
                    // EOF on stdout — collect stderr for the real reason
                    if let Some(mut stderr) = stderr_opt.take() {
                        let mut err_s = String::new();
                        let _ = stderr.read_to_string(&mut err_s);
                        if !err_s.trim().is_empty() {
                            last_err = err_s.trim().to_string();
                        } else if !init_buf.trim().is_empty() {
                            last_err = init_buf.trim().to_string();
                        }
                    }
                    break;
                }
                Ok(n) => {
                    let s = String::from_utf8_lossy(&chunk[..n]);
                    init_buf.push_str(&s);
                    if init_buf.contains("Initializing jdb") {
                        connected = true;
                        break;
                    }
                    if init_buf.contains("Unable to attach")
                        || init_buf.contains("Connection refused")
                        || init_buf.contains("java.net.ConnectException")
                        || init_buf.contains("Error")
                    {
                        last_err = init_buf.trim().to_string();
                        break;
                    }
                }
                Err(e) => {
                    last_err = e.to_string();
                    break;
                }
            }
        }

        if connected {
            return Ok((child, stdin, stdout));
        }

        let _ = child.kill();
        let _ = child.wait();
        if let Some(mut stderr) = stderr_opt.take() {
            let mut err_s = String::new();
            let _ = stderr.read_to_string(&mut err_s);
            if !err_s.trim().is_empty() {
                last_err = err_s.trim().to_string();
            }
        }
        thread::sleep(Duration::from_millis(300));
    }

    let concise_err = last_err
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("at "))
        .unwrap_or(last_err.trim());
    Err(format!(
        "Could not attach jdb to JVM on 127.0.0.1:{port}: {concise_err}"
    ))
}

fn run_java_dap_server(stream: TcpStream, workspace_root: PathBuf) {
    let writer = Arc::new(DapWriter::new(
        stream.try_clone().expect("Failed cloning Java DAP stream"),
    ));
    let mut reader = BufReader::new(stream);
    let mut controller: Option<JdbController> = None;

    while let Ok(Some(msg)) = read_dap_message(&mut reader) {
        let msg_type = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if msg_type != "request" {
            // Ignore responses to our reverse requests (e.g. runInTerminal)
            continue;
        }
        let req_seq = msg.get("seq").and_then(|v| v.as_u64()).unwrap_or(0);
        let command = msg
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let args = msg.get("arguments").cloned().unwrap_or_else(|| json!({}));

        match command.as_str() {
            "initialize" => {
                writer.send_response(
                    req_seq,
                    "initialize",
                    true,
                    json!({
                        "supportsConfigurationDoneRequest": true,
                        "supportsEvaluateForHovers": true,
                        "supportsTerminateRequest": true,
                        "supportsSetVariable": false,
                    }),
                    None,
                );
                writer.send_event("initialized", json!({}));
            }

            "launch" => {
                let main_class = args
                    .get("mainClass")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Main")
                    .to_string();
                let class_paths: Vec<String> = args
                    .get("classPaths")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                let cwd_str = args
                    .get("cwd")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(PathBuf::from)
                    .unwrap_or_else(|| workspace_root.clone());
                let prog_args: Vec<String> = args
                    .get("args")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                let env_map: HashMap<String, String> = args
                    .get("env")
                    .and_then(|v| v.as_object())
                    .map(|obj| {
                        obj.iter()
                            .map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                let console = args
                    .get("console")
                    .and_then(|v| v.as_str())
                    .unwrap_or("integratedTerminal")
                    .to_string();
                let stop_on_entry = args
                    .get("stopOnEntry")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let source_file = args
                    .get("sourceFile")
                    .and_then(|v| v.as_str())
                    .map(String::from);

                let cp_sep = if cfg!(target_os = "windows") { ";" } else { ":" };
                let cp_joined = if class_paths.is_empty() {
                    ".".to_string()
                } else {
                    class_paths.join(cp_sep)
                };

                // Allocate a free local port for JDWP
                let jdwp_port = match TcpListener::bind("127.0.0.1:0") {
                    Ok(l) => l.local_addr().map(|a| a.port()).unwrap_or(5005),
                    Err(_) => 5005,
                };

                let java_exe = resolve_dap_executable("java");
                let jdb_exe = resolve_dap_executable("jdb");
                let jdwp_arg = format!(
                    "-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:{jdwp_port}"
                );

                let mut java_args = vec![
                    jdwp_arg,
                    "-Dfile.encoding=UTF-8".to_string(),
                    "-cp".to_string(),
                    cp_joined,
                    main_class.clone(),
                ];
                java_args.extend(prog_args);

                let mut internal_java_child: Option<Child> = None;

                if console.eq_ignore_ascii_case("internalConsole") {
                    let mut cmd = Command::new(&java_exe);
                    apply_live_dap_env(&mut cmd);
                    cmd.args(&java_args)
                        .current_dir(&cwd_str)
                        .envs(&env_map)
                        .stdout(Stdio::piped())
                        .stderr(Stdio::piped());
                    #[cfg(target_os = "windows")]
                    {
                        use std::os::windows::process::CommandExt;
                        cmd.creation_flags(0x08000000);
                    }
                    match cmd.spawn() {
                        Ok(mut jc) => {
                            if let Some(jout) = jc.stdout.take() {
                                let w = Arc::clone(&writer);
                                thread::spawn(move || {
                                    let mut r = BufReader::new(jout);
                                    let mut buf = [0u8; 1024];
                                    while let Ok(n) = r.read(&mut buf) {
                                        if n == 0 {
                                            break;
                                        }
                                        w.send_output("stdout", &String::from_utf8_lossy(&buf[..n]));
                                    }
                                });
                            }
                            if let Some(jerr) = jc.stderr.take() {
                                let w = Arc::clone(&writer);
                                thread::spawn(move || {
                                    let mut r = BufReader::new(jerr);
                                    let mut buf = [0u8; 1024];
                                    while let Ok(n) = r.read(&mut buf) {
                                        if n == 0 {
                                            break;
                                        }
                                        w.send_output("stderr", &String::from_utf8_lossy(&buf[..n]));
                                    }
                                });
                            }
                            internal_java_child = Some(jc);
                        }
                        Err(e) => {
                            writer.send_response(
                                req_seq,
                                "launch",
                                false,
                                json!({}),
                                Some(&format!("Failed launching java: {e}")),
                            );
                            continue;
                        }
                    }
                } else {
                    // Launch inside Buz IDE's Integrated Terminal so Scanner(System.in) & System.out work interactively!
                    let mut term_args = vec![java_exe.clone()];
                    term_args.extend(java_args);
                    writer.send_reverse_request(
                        "runInTerminal",
                        json!({
                            "kind": "integrated",
                            "title": format!("Java Debug ({main_class})"),
                            "cwd": cwd_str.to_string_lossy(),
                            "args": term_args,
                            "env": env_map,
                        }),
                    );
                }

                // Give the Integrated Terminal a brief head start before first jdb attach probe
                thread::sleep(Duration::from_millis(350));

                match spawn_jdb_with_retry(&jdb_exe, jdwp_port, &cwd_str) {
                    Ok((jdb_child, jdb_stdin, mut jdb_stdout)) => {
                        let sync = Arc::new(Mutex::new(JdbReaderSync { pending: None }));
                        let current_thread_name = Arc::new(Mutex::new("main".to_string()));
                        let sync_bg = Arc::clone(&sync);
                        let thread_name_bg = Arc::clone(&current_thread_name);
                        let writer_bg = Arc::clone(&writer);

                        // Spawn raw-chunk JDB stdout reader thread
                        thread::spawn(move || {
                            let mut raw_buf = [0u8; 2048];
                            let mut line_acc = String::new();
                            let mut pending_stop: Option<(&'static str, String)> = None;

                            loop {
                                match jdb_stdout.read(&mut raw_buf) {
                                    Ok(0) => {
                                        // Flush any pending command
                                        if let Ok(mut guard) = sync_bg.lock() {
                                            if let Some((buf, tx)) = guard.pending.take() {
                                                let _ = tx.send(buf);
                                            }
                                        }
                                        writer_bg.send_event("terminated", json!({}));
                                        break;
                                    }
                                    Ok(n) => {
                                        let chunk_str = String::from_utf8_lossy(&raw_buf[..n]);
                                        line_acc.push_str(&chunk_str);

                                        // Process all complete newline-terminated lines
                                        while let Some(nl_pos) = line_acc.find('\n') {
                                            let line = line_acc[..nl_pos].trim_end_matches('\r').to_string();
                                            line_acc.drain(..=nl_pos);

                                            if line.contains("The application exited")
                                                || line.contains("The application has been disconnected")
                                            {
                                                if let Ok(mut guard) = sync_bg.lock() {
                                                    if let Some((buf, tx)) = guard.pending.take() {
                                                        let _ = tx.send(buf);
                                                    }
                                                }
                                                writer_bg.send_output("console", &format!("[Java DAP] {line}\n"));
                                                writer_bg.send_event("terminated", json!({}));
                                                continue;
                                            }

                                            if let Some((reason, tname)) = parse_jdb_stop_event(&line) {
                                                if let Ok(mut tn) = thread_name_bg.lock() {
                                                    *tn = tname.clone();
                                                }
                                                pending_stop = Some((reason, tname));
                                                continue;
                                            }

                                            let delivered_to_pending = if let Ok(mut guard) = sync_bg.lock() {
                                                if let Some((ref mut buf, _)) = guard.pending {
                                                    buf.push(line.clone());
                                                    true
                                                } else {
                                                    false
                                                }
                                            } else {
                                                false
                                            };

                                            if !delivered_to_pending {
                                                let t = line.trim();
                                                if t.starts_with("Set breakpoint")
                                                    || t.starts_with("Deferring breakpoint")
                                                    || t.starts_with("Unable to set")
                                                {
                                                    writer_bg.send_output("console", &format!("[jdb] {t}\n"));
                                                }
                                            }
                                        }

                                        // Check if the remaining tail (without newline) is a JDB prompt
                                        if let Some(prompt_thread) = is_jdb_prompt(&line_acc) {
                                            if let Some(tname) = prompt_thread {
                                                if let Ok(mut tn) = thread_name_bg.lock() {
                                                    *tn = tname;
                                                }
                                            }
                                            line_acc.clear();

                                            // Complete any in-flight synchronous query
                                            if let Ok(mut guard) = sync_bg.lock() {
                                                if let Some((buf, tx)) = guard.pending.take() {
                                                    let _ = tx.send(buf);
                                                }
                                            }

                                            // Emit stopped event if a breakpoint/step hit preceded this prompt
                                            if let Some((reason, _tname)) = pending_stop.take() {
                                                writer_bg.send_event(
                                                    "stopped",
                                                    json!({
                                                        "reason": reason,
                                                        "threadId": 1,
                                                        "allThreadsStopped": true,
                                                    }),
                                                );
                                            }
                                        }
                                    }
                                    Err(_) => {
                                        writer_bg.send_event("terminated", json!({}));
                                        break;
                                    }
                                }
                            }
                        });

                        let mut source_files = HashMap::new();
                        if let Some(sf) = source_file {
                            if let Some(fname) = Path::new(&sf).file_name().and_then(|n| n.to_str()) {
                                source_files.insert(fname.to_string(), sf);
                            }
                        }

                        controller = Some(JdbController {
                            stdin: jdb_stdin,
                            child: jdb_child,
                            sync,
                            current_thread_name,
                            breakpoints_by_class: HashMap::new(),
                            source_files,
                            workspace_root: workspace_root.clone(),
                            internal_java_child,
                            stop_on_entry,
                            main_class: main_class.clone(),
                            launched_run: false,
                        });

                        writer.send_output(
                            "console",
                            &format!("[Java DAP] Attached jdb to {main_class} on 127.0.0.1:{jdwp_port}\n"),
                        );
                        writer.send_response(req_seq, "launch", true, json!({}), None);
                    }
                    Err(e) => {
                        if let Some(mut jc) = internal_java_child {
                            let _ = jc.kill();
                            let _ = jc.wait();
                        }
                        writer.send_response(req_seq, "launch", false, json!({}), Some(&e));
                    }
                }
            }

            "setBreakpoints" => {
                let source_path = args
                    .get("source")
                    .and_then(|s| s.get("path"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let req_lines: Vec<u64> = args
                    .get("breakpoints")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|b| b.get("line").and_then(|l| l.as_u64()))
                            .collect()
                    })
                    .unwrap_or_default();

                let mut bp_results = Vec::new();
                if let Some(ref mut ctrl) = controller {
                    if let Some(fname) = Path::new(source_path).file_name().and_then(|n| n.to_str()) {
                        ctrl.source_files
                            .insert(fname.to_string(), source_path.to_string());
                    }
                    let cls = derive_java_class_name(source_path, &ctrl.main_class);
                    let prev = ctrl
                        .breakpoints_by_class
                        .get(&cls)
                        .cloned()
                        .unwrap_or_default();
                    let next_set: HashSet<u64> = req_lines.iter().copied().collect();

                    for removed in prev.difference(&next_set) {
                        let _ = ctrl.send_command_wait(
                            &format!("clear {cls}:{removed}"),
                            Duration::from_millis(800),
                        );
                    }
                    for &line in &req_lines {
                        if !prev.contains(&line) {
                            let _ = ctrl.send_command_wait(
                                &format!("stop at {cls}:{line}"),
                                Duration::from_millis(800),
                            );
                        }
                        bp_results.push(json!({
                            "verified": true,
                            "line": line,
                            "source": { "path": source_path },
                        }));
                    }
                    ctrl.breakpoints_by_class.insert(cls, next_set);
                } else {
                    for &line in &req_lines {
                        bp_results.push(json!({ "verified": true, "line": line }));
                    }
                }
                writer.send_response(
                    req_seq,
                    "setBreakpoints",
                    true,
                    json!({ "breakpoints": bp_results }),
                    None,
                );
            }

            "setExceptionBreakpoints" => {
                writer.send_response(req_seq, "setExceptionBreakpoints", true, json!({}), None);
            }

            "configurationDone" => {
                if let Some(ref mut ctrl) = controller {
                    if !ctrl.launched_run {
                        ctrl.launched_run = true;
                        if ctrl.stop_on_entry {
                            let entry_cmd = format!("stop in {}.main", ctrl.main_class);
                            let _ = ctrl.send_command_wait(&entry_cmd, Duration::from_millis(800));
                        }
                        let _ = ctrl.send_command_no_wait("run");
                    }
                }
                writer.send_response(req_seq, "configurationDone", true, json!({}), None);
            }

            "threads" => {
                let tname = controller
                    .as_ref()
                    .and_then(|c| c.current_thread_name.lock().ok().map(|g| g.clone()))
                    .unwrap_or_else(|| "main".to_string());
                writer.send_response(
                    req_seq,
                    "threads",
                    true,
                    json!({ "threads": [{ "id": 1, "name": tname }] }),
                    None,
                );
            }

            "stackTrace" => {
                let mut stack_frames = Vec::new();
                if let Some(ref mut ctrl) = controller {
                    if let Ok(lines) = ctrl.send_command_wait("where", Duration::from_secs(2)) {
                        for frame in parse_jdb_where(&lines) {
                            let source_obj = frame.file_name.as_ref().map(|fname| {
                                let resolved = ctrl.resolve_source_path(fname);
                                json!({
                                    "name": fname,
                                    "path": resolved,
                                })
                            });
                            stack_frames.push(json!({
                                "id": frame.id,
                                "name": frame.name,
                                "source": source_obj,
                                "line": frame.line,
                                "column": 1,
                            }));
                        }
                    }
                }
                let total = stack_frames.len();
                writer.send_response(
                    req_seq,
                    "stackTrace",
                    true,
                    json!({ "stackFrames": stack_frames, "totalFrames": total }),
                    None,
                );
            }

            "scopes" => {
                let frame_id = args.get("frameId").and_then(|v| v.as_u64()).unwrap_or(1);
                writer.send_response(
                    req_seq,
                    "scopes",
                    true,
                    json!({
                        "scopes": [{
                            "name": "Locals",
                            "variablesReference": 1000 + frame_id,
                            "expensive": false,
                        }]
                    }),
                    None,
                );
            }

            "variables" => {
                let mut vars_json = Vec::new();
                if let Some(ref mut ctrl) = controller {
                    if let Ok(lines) = ctrl.send_command_wait("locals", Duration::from_secs(2)) {
                        for v in parse_jdb_locals(&lines) {
                            vars_json.push(json!({
                                "name": v.name,
                                "value": v.value,
                                "type": v.var_type,
                                "variablesReference": 0,
                            }));
                        }
                    }
                }
                writer.send_response(
                    req_seq,
                    "variables",
                    true,
                    json!({ "variables": vars_json }),
                    None,
                );
            }

            "evaluate" => {
                let expr = args
                    .get("expression")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let mut result_str = String::new();
                if let Some(ref mut ctrl) = controller {
                    if !expr.is_empty() {
                        if let Ok(lines) =
                            ctrl.send_command_wait(&format!("print {expr}"), Duration::from_secs(2))
                        {
                            result_str = parse_jdb_print(&lines, expr);
                        }
                    }
                }
                writer.send_response(
                    req_seq,
                    "evaluate",
                    true,
                    json!({
                        "result": if result_str.is_empty() { "null".to_string() } else { result_str },
                        "variablesReference": 0,
                    }),
                    None,
                );
            }

            "continue" => {
                if let Some(ref mut ctrl) = controller {
                    let _ = ctrl.send_command_no_wait("cont");
                }
                writer.send_response(
                    req_seq,
                    "continue",
                    true,
                    json!({ "allThreadsContinued": true }),
                    None,
                );
            }

            "next" => {
                if let Some(ref mut ctrl) = controller {
                    let _ = ctrl.send_command_no_wait("next");
                }
                writer.send_response(req_seq, "next", true, json!({}), None);
            }

            "stepIn" => {
                if let Some(ref mut ctrl) = controller {
                    let _ = ctrl.send_command_no_wait("step");
                }
                writer.send_response(req_seq, "stepIn", true, json!({}), None);
            }

            "stepOut" => {
                if let Some(ref mut ctrl) = controller {
                    let _ = ctrl.send_command_no_wait("step up");
                }
                writer.send_response(req_seq, "stepOut", true, json!({}), None);
            }

            "pause" => {
                if let Some(ref mut ctrl) = controller {
                    let _ = ctrl.send_command_no_wait("suspend");
                }
                writer.send_response(req_seq, "pause", true, json!({}), None);
                writer.send_event(
                    "stopped",
                    json!({
                        "reason": "pause",
                        "threadId": 1,
                        "allThreadsStopped": true,
                    }),
                );
            }

            "disconnect" | "terminate" => {
                if let Some(ref mut ctrl) = controller {
                    ctrl.shutdown();
                }
                controller = None;
                writer.send_response(req_seq, &command, true, json!({}), None);
                writer.send_event("terminated", json!({}));
                break;
            }

            other => {
                writer.send_response(req_seq, other, true, json!({}), None);
            }
        }
    }

    if let Some(ref mut ctrl) = controller {
        ctrl.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_jdb_prompts_without_trailing_newline() {
        assert_eq!(is_jdb_prompt("> "), Some(None));
        assert_eq!(is_jdb_prompt("main[1] "), Some(Some("main".into())));
        assert_eq!(is_jdb_prompt("Worker-2[12] "), Some(Some("Worker-2".into())));
        assert_eq!(is_jdb_prompt("Set breakpoint Main:5"), None);
    }

    #[test]
    fn parses_jdb_stop_events() {
        assert_eq!(
            parse_jdb_stop_event(r#"Breakpoint hit: "thread=main", Main.main(), line=5 bci=0"#),
            Some(("breakpoint", "main".into()))
        );
        assert_eq!(
            parse_jdb_stop_event(r#"Step completed: "thread=main", Main.add(), line=51 bci=0"#),
            Some(("step", "main".into()))
        );
    }

    #[test]
    fn parses_jdb_where_and_locals() {
        let where_lines = vec![
            "  [1] Main.add (Main.java:51)".to_string(),
            "  [2] Main.main (Main.java:22)".to_string(),
        ];
        let frames = parse_jdb_where(&where_lines);
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0].name, "Main.add");
        assert_eq!(frames[0].file_name.as_deref(), Some("Main.java"));
        assert_eq!(frames[0].line, 51);

        let local_lines = vec![
            "Method arguments:".to_string(),
            "a = 10.0".to_string(),
            "b = 5.0".to_string(),
            "Local variables:".to_string(),
            "validOperation = true".to_string(),
            "operator = '+'".to_string(),
        ];
        let vars = parse_jdb_locals(&local_lines);
        assert_eq!(vars.len(), 4);
        assert_eq!(vars[0].name, "a");
        assert_eq!(vars[0].value, "10.0");
        assert_eq!(vars[0].var_type, "double");
        assert_eq!(vars[2].var_type, "boolean");
        assert_eq!(vars[3].var_type, "char");
    }
}
