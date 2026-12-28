use crate::config::RunConfig;
use crate::extensions::{collect_installed_toolchain_bins, collect_installed_toolchain_env, default_toolchains_root};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyOutputPayload {
    pub session_id: String,
    pub data: String,
}

pub struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct PtyState {
    pub sessions: Mutex<HashMap<String, PtySession>>,
    pub active_id: Mutex<Option<String>>,
}

pub fn resolve_shell(configured: &str) -> String {
    let trimmed = configured.trim();
    if !trimmed.is_empty() && trimmed != "auto" {
        return trimmed.to_string();
    }
    #[cfg(target_os = "windows")]
    {
        "powershell.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".to_string())
    }
}


/// Returns true when the resolved shell is Windows PowerShell or PowerShell Core (`pwsh`).
pub fn is_powershell_shell(shell: &str) -> bool {
    let lower = shell.trim().to_ascii_lowercase();
    lower.contains("powershell") || lower.contains("pwsh")
}

fn ensure_ps_invocation(stage: &str) -> String {
    let trimmed = stage.trim();
    // In PowerShell, a bare quoted path like `"D:\test code\main"` prints the string instead of executing it.
    if trimmed.starts_with('"') || trimmed.starts_with('\'') {
        format!("& {trimmed}")
    } else {
        trimmed.to_string()
    }
}

/// Adapts POSIX `&&`-chained run commands so they work cleanly in Windows PowerShell 5.1+
/// (which rejects `&&` and requires `&` to execute a quoted binary path).
pub fn adapt_command_for_shell(cmd: &str, shell: &str) -> String {
    if !is_powershell_shell(shell) {
        return cmd.to_string();
    }
    if !cmd.contains(" && ") {
        return ensure_ps_invocation(cmd);
    }
    let parts: Vec<String> = cmd.split(" && ").map(ensure_ps_invocation).collect();
    let mut iter = parts.into_iter().rev();
    let Some(mut acc) = iter.next() else {
        return cmd.to_string();
    };
    for part in iter {
        acc = format!("{part}; if ($?) {{ {acc} }}");
    }
    acc
}

/// Resolves the command string for `Run` according to `mode` ("file" | "project")
/// and substitutes `${file}`, `${fileDir}`, and `${fileNameNoExt}`.
pub fn resolve_run_command(
    run_cfg: &RunConfig,
    mode: &str,
    file_path: Option<&str>,
) -> Result<String, String> {
    if mode == "project" {
        let cmd = run_cfg.project_command.trim();
        if cmd.is_empty() {
            return Err(
                "No project_command configured in config.json (run.project_command)".into(),
            );
        }
        return Ok(cmd.to_string());
    }

    let path_str = file_path.ok_or_else(|| "No active saved file to run".to_string())?;
    let path = Path::new(path_str);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_lowercase()))
        .ok_or_else(|| format!("File has no extension: {path_str}"))?;

    let template = run_cfg
        .file_commands
        .get(&ext)
        .ok_or_else(|| format!("No run command configured for extension '{ext}' in config.json"))?;

    let file_dir = path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| ".".to_string());

    let file_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();

    let resolved = template
        .replace("${file}", path_str)
        .replace("${fileDir}", &file_dir)
        .replace("${fileNameNoExt}", file_stem);

    Ok(resolved)
}

pub fn spawn_session(
    app: AppHandle,
    state: &PtyState,
    session_id: Option<String>,
    cwd: Option<String>,
    shell_cfg: &str,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let sid = session_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "term-1".to_string());

    {
        let mut guard = state
            .sessions
            .lock()
            .map_err(|_| "Failed to lock PTY state".to_string())?;
        if let Some(mut existing) = guard.remove(&sid) {
            let _ = existing.child.kill();
        }
    }

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(4),
            cols: cols.max(20),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let shell = resolve_shell(shell_cfg);
    let mut cmd = CommandBuilder::new(&shell);
    // Ensure UTF-8 encoding across shells, Python, Node, and C/C++ tools so Arabic text renders cleanly
    cmd.env("PYTHONUTF8", "1");
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.env("LANG", "en_US.UTF-8");
    cmd.env("LC_ALL", "en_US.UTF-8");
    #[cfg(target_os = "windows")]
    {
        if is_powershell_shell(&shell) {
            cmd.args([
                "-NoLogo",
                "-NoExit",
                "-Command",
                "chcp 65001 > $null; [Console]::InputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8",
            ]);
        } else if shell.to_ascii_lowercase().contains("cmd") {
            cmd.args(["/K", "chcp 65001 > nul"]);
        }
    }

    // Scrub AppImage-injected env vars so the integrated shell and host tools (e.g. system python3)
    // run cleanly without inheriting /tmp/.mount_... paths.
    if std::env::var_os("APPIMAGE").is_some() || std::env::var_os("APPDIR").is_some() {
        for key in [
            "PYTHONHOME",
            "PYTHONPATH",
            "LD_LIBRARY_PATH",
            "APPDIR",
            "APPIMAGE",
            "ARGV0",
            "OWD",
            "PERLLIB",
            "QT_PLUGIN_PATH",
            "GTK_PATH",
            "GSETTINGS_SCHEMA_DIR",
        ] {
            cmd.env_remove(key);
        }
    }
    if let Some(dir) = cwd {
        if Path::new(&dir).is_dir() {
            cmd.cwd(dir);
        }
    }

    // Automatically prepend any isolated Buz IDE toolchains and their env vars (e.g. CARGO_HOME, RUSTUP_HOME)
    let toolchains_root = default_toolchains_root();
    let extra_bins = collect_installed_toolchain_bins(&toolchains_root);
    if !extra_bins.is_empty() {
        let existing_path = std::env::var_os("PATH").unwrap_or_default();
        let mut combined = extra_bins;
        combined.extend(std::env::split_paths(&existing_path));
        if let Ok(joined) = std::env::join_paths(combined) {
            cmd.env("PATH", joined);
        }
    }
    for (k, v) in collect_installed_toolchain_env(&toolchains_root) {
        cmd.env(k, v);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn shell: {e}"))?;

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to take PTY writer: {e}"))?;

    let emit_sid = sid.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending: Vec<u8> = Vec::new();
        let emit_chunk = |data: String| {
            let _ = app.emit(
                "pty://output",
                PtyOutputPayload {
                    session_id: emit_sid.clone(),
                    data,
                },
            );
        };
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    if !pending.is_empty() {
                        emit_chunk(String::from_utf8_lossy(&pending).into_owned());
                    }
                    break;
                }
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    match std::str::from_utf8(&pending) {
                        Ok(valid) => {
                            emit_chunk(valid.to_string());
                            pending.clear();
                        }
                        Err(err) => {
                            let valid_up_to = err.valid_up_to();
                            if valid_up_to > 0 {
                                if let Ok(prefix) = std::str::from_utf8(&pending[..valid_up_to]) {
                                    emit_chunk(prefix.to_string());
                                }
                            }
                            if let Some(invalid_len) = err.error_len() {
                                // Emit replacement for genuinely invalid bytes and advance
                                emit_chunk("\u{FFFD}".to_string());
                                pending.drain(..valid_up_to + invalid_len);
                            } else {
                                // Incomplete multi-byte UTF-8 sequence (e.g. Arabic 2-byte char split across reads)
                                pending.drain(..valid_up_to);
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
    });

    {
        let mut guard = state
            .sessions
            .lock()
            .map_err(|_| "Failed to lock PTY state".to_string())?;
        guard.insert(
            sid.clone(),
            PtySession {
                master: pair.master,
                writer,
                child,
            },
        );
    }
    if let Ok(mut active) = state.active_id.lock() {
        *active = Some(sid.clone());
    }

    Ok(sid)
}

pub fn set_active_session(state: &PtyState, session_id: &str) -> Result<(), String> {
    let mut active = state
        .active_id
        .lock()
        .map_err(|_| "Failed to lock PTY active_id".to_string())?;
    *active = Some(session_id.to_string());
    Ok(())
}

fn resolve_target_id(
    sessions: &HashMap<String, PtySession>,
    active_id: &Option<String>,
    requested: Option<&str>,
) -> Option<String> {
    if let Some(req) = requested {
        if sessions.contains_key(req) {
            return Some(req.to_string());
        }
    }
    if let Some(act) = active_id {
        if sessions.contains_key(act) {
            return Some(act.clone());
        }
    }
    sessions.keys().next().cloned()
}

pub fn write_input(
    state: &PtyState,
    session_id: Option<&str>,
    data: &str,
) -> Result<(), String> {
    let active_snapshot = state.active_id.lock().ok().and_then(|g| g.clone());
    let mut guard = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock PTY state".to_string())?;
    let target_id = resolve_target_id(&guard, &active_snapshot, session_id)
        .ok_or_else(|| "Terminal session is not active".to_string())?;
    let session = guard
        .get_mut(&target_id)
        .ok_or_else(|| "Terminal session is not active".to_string())?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to PTY: {e}"))?;
    session
        .writer
        .flush()
        .map_err(|e| format!("Failed to flush PTY: {e}"))?;
    Ok(())
}

pub fn resize_session(
    state: &PtyState,
    session_id: Option<&str>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let active_snapshot = state.active_id.lock().ok().and_then(|g| g.clone());
    let guard = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock PTY state".to_string())?;
    if let Some(target_id) = resolve_target_id(&guard, &active_snapshot, session_id) {
        if let Some(session) = guard.get(&target_id) {
            session
                .master
                .resize(PtySize {
                    rows: rows.max(4),
                    cols: cols.max(20),
                    pixel_width: 0,
                    pixel_height: 0,
                })
                .map_err(|e| format!("Failed to resize PTY: {e}"))?;
        }
    }
    Ok(())
}

pub fn kill_session(state: &PtyState, session_id: Option<&str>) -> Result<(), String> {
    let mut guard = state
        .sessions
        .lock()
        .map_err(|_| "Failed to lock PTY state".to_string())?;
    if let Some(sid) = session_id {
        if let Some(mut session) = guard.remove(sid) {
            let _ = session.child.kill();
        }
        if let Ok(mut active) = state.active_id.lock() {
            if active.as_deref() == Some(sid) {
                *active = guard.keys().next().cloned();
            }
        }
    } else {
        for (_, mut session) in guard.drain() {
            let _ = session.child.kill();
        }
        if let Ok(mut active) = state.active_id.lock() {
            *active = None;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;

    #[test]
    fn substitutes_file_variables_for_c_java_and_python() {
        let cfg = AppConfig::default();

        let py_cmd = resolve_run_command(&cfg.run, "file", Some("/proj/app.py")).unwrap();
        assert_eq!(py_cmd, "python \"/proj/app.py\"");

        let c_cmd = resolve_run_command(&cfg.run, "file", Some("/proj/src/main.c")).unwrap();
        assert_eq!(
            c_cmd,
            "gcc \"/proj/src/main.c\" -o \"/proj/src/main\" && \"/proj/src/main\""
        );

        let java_cmd =
            resolve_run_command(&cfg.run, "file", Some("/proj/Hello.java")).unwrap();
        assert_eq!(
            java_cmd,
            "javac \"/proj/Hello.java\" && java -cp \"/proj\" \"Hello\""
        );
    }

    #[test]
    fn resolves_project_mode_and_errors_when_empty() {
        let mut cfg = AppConfig::default();
        assert!(resolve_run_command(&cfg.run, "project", None).is_err());

        cfg.run.project_command = "cargo run".into();
        let cmd = resolve_run_command(&cfg.run, "project", None).unwrap();
        assert_eq!(cmd, "cargo run");
    }

    #[test]
    fn adapts_chained_and_quoted_commands_for_powershell() {
        let java = r#"javac "D:\test code\Main.java" && java -cp "D:\test code" "Main""#;
        assert_eq!(
            adapt_command_for_shell(java, "powershell.exe"),
            r#"javac "D:\test code\Main.java"; if ($?) { java -cp "D:\test code" "Main" }"#
        );

        let c = r#"gcc "D:\test code\main.c" -o "D:\test code/main" && "D:\test code/main""#;
        assert_eq!(
            adapt_command_for_shell(c, "powershell.exe"),
            r#"gcc "D:\test code\main.c" -o "D:\test code/main"; if ($?) { & "D:\test code/main" }"#
        );

        let rs = r#"rustc "D:\test code\main.rs" -o "D:\test code/main" && "D:\test code/main""#;
        assert_eq!(
            adapt_command_for_shell(rs, "pwsh.exe"),
            r#"rustc "D:\test code\main.rs" -o "D:\test code/main"; if ($?) { & "D:\test code/main" }"#
        );

        // Single-stage commands stay unchanged on PowerShell
        let py = r#"python "D:\test code\app.py""#;
        assert_eq!(adapt_command_for_shell(py, "powershell.exe"), py);
        let go = r#"go run "D:\test code\main.go""#;
        assert_eq!(adapt_command_for_shell(go, "powershell.exe"), go);

        // POSIX shells stay completely unchanged
        assert_eq!(adapt_command_for_shell(java, "/bin/bash"), java);
        assert_eq!(adapt_command_for_shell(c, "cmd.exe"), c);
    }

    #[test]
    fn rejects_unsupported_file_extension() {
        let cfg = AppConfig::default();
        let err = resolve_run_command(&cfg.run, "file", Some("/proj/notes.xyz")).unwrap_err();
        assert!(err.contains(".xyz"));
    }

    #[test]
    fn spawns_real_pty_and_captures_output() {
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty");

        #[cfg(windows)]
        let cmd = {
            let mut c = CommandBuilder::new("cmd.exe");
            c.arg("/C");
            c.arg("echo BUZ_PTY_OK");
            c
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut c = CommandBuilder::new("/bin/sh");
            c.arg("-c");
            c.arg("echo BUZ_PTY_OK");
            c
        };
        let mut child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("reader");
        let reader_handle = std::thread::spawn(move || {
            let mut out = String::new();
            let mut buf = [0u8; 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        out.push_str(&String::from_utf8_lossy(&buf[..n]));
                        if out.contains("BUZ_PTY_OK") {
                            break;
                        }
                    }
                }
            }
            out
        });

        let _ = child.wait();
        drop(pair.master);
        let out = reader_handle.join().expect("reader thread");

        assert!(
            out.contains("BUZ_PTY_OK"),
            "expected BUZ_PTY_OK in PTY output, got: {out:?}"
        );
    }
}
