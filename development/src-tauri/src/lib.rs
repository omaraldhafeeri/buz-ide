pub mod agent;
pub mod cli;
pub mod config;
pub mod dap;
mod java_dap;
pub mod diff;
pub mod extensions;
pub mod git;
pub mod hashline;
pub mod llm;
pub mod lsp;
pub mod mcp;
pub mod pty;
pub mod plugins;
pub mod repo_index;
pub mod themes;
pub mod todo;
pub mod updater;
pub mod preview;
pub mod workspace;

use agent::{AgentApprovalState, EditDecision};
use cli::{LaunchTarget, LaunchTargetState};
use config::{load_or_init_config, save_config_to_dir, AppConfig};
use diff::{compute_unified_diff, DiffSummary};
use extensions::{
    default_toolchains_root, fetch_registry, get_extension_statuses,
    install_extension_with_progress, uninstall_extension, ExtensionEntry, ExtensionInstallState,
    ExtensionStatus, InstalledRecord, RegistryIndex,
    default_extension_settings_path, get_extension_settings, set_extension_settings, load_all_extension_settings, reset_extension_settings, AllExtensionSettings, ExtensionSettingsMap,
};
use llm::ollama::OllamaProvider;
use llm::openai_compat::OpenAiCompatProvider;
use llm::secrets::{
    delete_provider_api_key, get_provider_key_status, resolve_provider_api_key,
    set_provider_api_key, KeyStatus,
};
use llm::prompts::{build_creator_system_prompt, build_system_prompt, collect_context_files};
use llm::{
    create_provider, is_openai_compat_provider, ChatContextPayload, ChatMessage, LlmChunkEvent,
    LlmHealthResponse, LlmState,
};
use pty::{adapt_command_for_shell, kill_session, resize_session, resolve_run_command, resolve_shell, set_active_session, spawn_session, write_input, PtyState};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use todo::{
    build_diff_sync_prompt, build_plan_generation_prompt, build_stuck_split_prompt,
    parse_diff_sync_result, parse_subtasks_from_llm, parse_tasks_from_llm, AtomicSubtask,
    AtomicTask, DiffSyncResult,
};
use updater::{check_for_update, download_and_install_update, UpdateInfo};
use git::{GitBranchInfo, GitCommitEntry, GitDiffResult, GitStatusResult};
use lsp::{LspCompletionItem, LspHoverResult, LspLocation, LspManager, LspServerStatus};
use preview::{LivePreviewInfo, LivePreviewState};
use workspace::{list_workspace_tree, read_text_file, resolve_inside_workspace, search_workspace_files, write_text_file, ActiveWorkspaceState, FileNode, WorkspaceSearchResult};

#[derive(Debug, Serialize)]
pub struct LoadedConfigResponse {
    pub config: AppConfig,
    pub path: String,
}

fn resolve_config_dir() -> PathBuf {
    if let Some(dir) = dirs::config_dir().map(|d| d.join("buz-ide")) {
        let _ = std::fs::create_dir_all(&dir);
        return dir;
    }
    if let Some(home) = dirs::home_dir().map(|h| h.join(".buz-ide")) {
        let _ = std::fs::create_dir_all(&home);
        return home;
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn with_resolved_api_key(cfg: &AppConfig) -> AppConfig {
    let mut resolved = cfg.clone();
    if let Some((secret, _)) = resolve_provider_api_key(&resolved.llm.provider) {
        resolved.llm.api_key = secret;
    }
    resolved
}

async fn run_oneshot_llm(cfg: &AppConfig, user_prompt: String) -> Result<String, String> {
    let resolved = with_resolved_api_key(cfg);
    let provider = create_provider(&resolved.llm.provider).map_err(|e| e.to_string())?;
    let messages = vec![
        ChatMessage {
            role: "system".into(),
            content: "You are Buz IDE's structured JSON task planner. Return ONLY a single valid JSON object matching the user's requested schema. Do NOT include explanations, markdown prose, or <buz_todo> tags.".into(),
        },
        ChatMessage {
            role: "user".into(),
            content: user_prompt,
        },
    ];
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let mut collected = String::new();
    provider
        .stream_chat(
            &resolved.llm,
            &messages,
            cancel_flag,
            Box::new(|delta| collected.push_str(&delta)),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(collected)
}

#[tauri::command]
fn get_launch_target(state: State<'_, LaunchTargetState>) -> Option<LaunchTarget> {
    state.take()
}

#[tauri::command]
async fn updater_check(app: AppHandle) -> Result<UpdateInfo, String> {
    check_for_update(&app).await
}

#[tauri::command]
async fn updater_install(app: AppHandle) -> Result<(), String> {
    download_and_install_update(&app).await
}

#[tauri::command]
fn load_config() -> Result<LoadedConfigResponse, String> {
    let dir = resolve_config_dir();
    let (config, path) = load_or_init_config(&dir).map_err(|e| e.to_string())?;
    Ok(LoadedConfigResponse {
        config,
        path: path.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn save_config(config: AppConfig) -> Result<LoadedConfigResponse, String> {
    let dir = resolve_config_dir();
    let path = save_config_to_dir(&dir, &config).map_err(|e| e.to_string())?;
    Ok(LoadedConfigResponse {
        config,
        path: path.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
fn list_workspace_files(
    ws_state: State<'_, ActiveWorkspaceState>,
    root_path: String,
) -> Result<Vec<FileNode>, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let root = Path::new(&root_path);
    let tree = list_workspace_tree(
        root,
        cfg.workspace.respect_gitignore,
        &cfg.workspace.ignore_patterns,
    )
    .map_err(|e| e.to_string())?;
    let _ = ws_state.set_root(root);
    Ok(tree)
}

#[tauri::command]
fn search_workspace(
    ws_state: State<'_, ActiveWorkspaceState>,
    query: String,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<WorkspaceSearchResult, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    search_workspace_files(&root, &query, case_sensitive, whole_word, 500).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_file(path: String) -> Result<String, String> {
    read_text_file(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_file(
    app: AppHandle,
    preview_state: State<'_, LivePreviewState>,
    path: String,
    content: String,
) -> Result<(), String> {
    write_text_file(Path::new(&path), &content).map_err(|e| e.to_string())?;
    preview_state.notify_path(&path);
    let _ = app.emit("preview:changed", &path);
    Ok(())
}

#[tauri::command]
fn create_folder(
    ws_state: State<'_, ActiveWorkspaceState>,
    path: String,
) -> Result<String, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let (safe_path, _) =
        resolve_inside_workspace(&root, Path::new(&path), true).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&safe_path).map_err(|e| format!("Failed to create folder: {e}"))?;
    Ok(safe_path.to_string_lossy().into_owned())
}

#[tauri::command]
fn rename_entry(
    ws_state: State<'_, ActiveWorkspaceState>,
    old_path: String,
    new_path: String,
) -> Result<String, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let canonical_root = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
    let (old_safe, _) =
        resolve_inside_workspace(&root, Path::new(&old_path), true).map_err(|e| e.to_string())?;
    if old_safe == canonical_root {
        return Err("Cannot rename the workspace root folder.".into());
    }
    let (new_safe, _) =
        resolve_inside_workspace(&root, Path::new(&new_path), true).map_err(|e| e.to_string())?;
    if old_safe == new_safe {
        return Ok(new_safe.to_string_lossy().into_owned());
    }
    if new_safe.exists()
        && !old_safe
            .to_string_lossy()
            .eq_ignore_ascii_case(&new_safe.to_string_lossy())
    {
        return Err("A file or folder with that name already exists.".into());
    }
    if let Some(parent) = new_safe.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Failed to prepare parent folder: {e}"))?;
    }
    std::fs::rename(&old_safe, &new_safe).map_err(|e| format!("Failed to rename: {e}"))?;
    Ok(new_safe.to_string_lossy().into_owned())
}

#[tauri::command]
fn delete_entry(
    ws_state: State<'_, ActiveWorkspaceState>,
    path: String,
) -> Result<(), String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let canonical_root = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
    let (safe_path, _) =
        resolve_inside_workspace(&root, Path::new(&path), true).map_err(|e| e.to_string())?;
    if safe_path == canonical_root {
        return Err("Cannot delete the workspace root folder.".into());
    }
    if !safe_path.exists() {
        return Ok(());
    }
    if safe_path.is_dir() {
        std::fs::remove_dir_all(&safe_path).map_err(|e| format!("Failed to delete folder: {e}"))?;
    } else {
        std::fs::remove_file(&safe_path).map_err(|e| format!("Failed to delete file: {e}"))?;
    }
    Ok(())
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn resolve_unique_copy_target(dest_dir: &Path, original_name: &str, is_dir: bool) -> PathBuf {
    let initial = dest_dir.join(original_name);
    if !initial.exists() {
        return initial;
    }

    let (stem, ext) = if is_dir {
        (original_name.to_string(), String::new())
    } else {
        let p = Path::new(original_name);
        match (
            p.file_stem().and_then(|s| s.to_str()),
            p.extension().and_then(|e| e.to_str()),
        ) {
            (Some(s), Some(e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
            _ => (original_name.to_string(), String::new()),
        }
    };

    let first_copy = dest_dir.join(format!("{stem} copy{ext}"));
    if !first_copy.exists() {
        return first_copy;
    }

    for n in 2..1000 {
        let candidate = dest_dir.join(format!("{stem} copy {n}{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }

    dest_dir.join(format!("{stem} copy_new{ext}"))
}

#[tauri::command]
fn copy_entry(
    ws_state: State<'_, ActiveWorkspaceState>,
    src_path: String,
    dest_dir: String,
) -> Result<String, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let (src_safe, _) =
        resolve_inside_workspace(&root, Path::new(&src_path), true).map_err(|e| e.to_string())?;
    let (dest_safe, _) =
        resolve_inside_workspace(&root, Path::new(&dest_dir), true).map_err(|e| e.to_string())?;

    if !src_safe.exists() {
        return Err("Source file or folder does not exist.".into());
    }
    if !dest_safe.is_dir() {
        return Err("Destination must be a folder.".into());
    }
    if src_safe.is_dir() && dest_safe.starts_with(&src_safe) {
        return Err("Cannot copy a folder into itself.".into());
    }

    let original_name = src_safe
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid source name.".to_string())?;
    let is_dir = src_safe.is_dir();
    let target = resolve_unique_copy_target(&dest_safe, original_name, is_dir);

    if is_dir {
        copy_dir_recursive(&src_safe, &target).map_err(|e| format!("Failed to copy folder: {e}"))?;
    } else {
        std::fs::copy(&src_safe, &target).map_err(|e| format!("Failed to copy file: {e}"))?;
    }

    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
fn reveal_in_explorer(
    ws_state: State<'_, ActiveWorkspaceState>,
    path: String,
) -> Result<(), String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let (safe_path, _) =
        resolve_inside_workspace(&root, Path::new(&path), true).map_err(|e| e.to_string())?;
    if !safe_path.exists() {
        return Err("Target path does not exist.".into());
    }

    #[cfg(target_os = "windows")]
    {
        let raw = safe_path.to_string_lossy();
        let clean = raw.strip_prefix(r#"\\?\"#).unwrap_or(&raw).to_string();
        let mut cmd = std::process::Command::new("explorer");
        if safe_path == root {
            cmd.arg(&clean);
        } else {
            cmd.arg(format!("/select,{clean}"));
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to open File Explorer: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("-R")
            .arg(&safe_path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let target_dir = if safe_path.is_dir() {
            safe_path.as_path()
        } else {
            safe_path.parent().unwrap_or(safe_path.as_path())
        };
        std::process::Command::new("xdg-open")
            .arg(target_dir)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
fn pty_spawn(
    app: AppHandle,
    state: State<'_, PtyState>,
    session_id: Option<String>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<String, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    spawn_session(app, &state, session_id, cwd, &cfg.terminal.shell, cols, rows)
}

#[tauri::command]
fn pty_write(
    state: State<'_, PtyState>,
    data: String,
    session_id: Option<String>,
) -> Result<(), String> {
    write_input(&state, session_id.as_deref(), &data)
}

#[tauri::command]
fn pty_resize(
    state: State<'_, PtyState>,
    cols: u16,
    rows: u16,
    session_id: Option<String>,
) -> Result<(), String> {
    resize_session(&state, session_id.as_deref(), cols, rows)
}

#[tauri::command]
fn pty_kill(
    state: State<'_, PtyState>,
    session_id: Option<String>,
) -> Result<(), String> {
    kill_session(&state, session_id.as_deref())
}

#[tauri::command]
fn pty_set_active(
    state: State<'_, PtyState>,
    session_id: String,
) -> Result<(), String> {
    set_active_session(&state, &session_id)
}

#[tauri::command]
fn run_target(
    state: State<'_, PtyState>,
    mode: String,
    file_path: Option<String>,
) -> Result<String, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let raw_cmd = resolve_run_command(&cfg.run, &mode, file_path.as_deref())?;
    let shell = resolve_shell(&cfg.terminal.shell);
    let cmd = adapt_command_for_shell(&raw_cmd, &shell);
    let line = format!("{cmd}\r");
    write_input(&state, None, &line)?;
    Ok(cmd)
}

#[tauri::command]
fn stop_run(state: State<'_, PtyState>) -> Result<(), String> {
    write_input(&state, None, "\x03")
}

#[tauri::command]
fn llm_get_key_status(provider: String) -> KeyStatus {
    get_provider_key_status(&provider)
}

#[tauri::command]
fn llm_set_api_key(provider: String, api_key: String) -> Result<KeyStatus, String> {
    set_provider_api_key(&provider, &api_key)?;
    Ok(get_provider_key_status(&provider))
}

#[tauri::command]
fn llm_delete_api_key(provider: String) -> Result<KeyStatus, String> {
    delete_provider_api_key(&provider)?;
    Ok(get_provider_key_status(&provider))
}

fn is_canonical_provider_host(provider: &str, base_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(base_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" && !provider.trim().eq_ignore_ascii_case("custom") {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    match provider.trim().to_ascii_lowercase().as_str() {
        "openrouter" => host.eq_ignore_ascii_case("openrouter.ai"),
        "groq" => host.eq_ignore_ascii_case("api.groq.com"),
        "gemini" => host.eq_ignore_ascii_case("generativelanguage.googleapis.com"),
        "openai" => host.eq_ignore_ascii_case("api.openai.com"),
        "anthropic" => host.eq_ignore_ascii_case("api.anthropic.com"),
        "deepseek" => host.eq_ignore_ascii_case("api.deepseek.com"),
        "custom" => true,
        _ => false,
    }
}

async fn run_provider_health(
    provider: String,
    base_url: String,
    model: String,
    override_api_key: Option<String>,
) -> Result<LlmHealthResponse, String> {
    if provider.trim().eq_ignore_ascii_case("ollama") {
        let client = OllamaProvider::new().map_err(|e| e.to_string())?;
        return match client.health_check(&base_url).await {
            Ok(models) => {
                let mut model_context_lengths = std::collections::HashMap::new();
                let active_context_length = if !model.trim().is_empty() {
                    let ctx = client.fetch_model_context_length(&base_url, &model).await;
                    if let Some(len) = ctx {
                        model_context_lengths.insert(model.clone(), len);
                    }
                    ctx
                } else {
                    None
                };
                Ok(LlmHealthResponse {
                    reachable: true,
                    provider,
                    model,
                    available_models: models,
                    error: None,
                    model_context_lengths,
                    active_context_length,
                })
            }
            Err(err) => Ok(LlmHealthResponse {
                reachable: false,
                provider,
                model,
                available_models: vec![],
                error: Some(err.to_string()),
                model_context_lengths: std::collections::HashMap::new(),
                active_context_length: None,
            }),
        };
    }

    if is_openai_compat_provider(&provider) {
        let effective_key = override_api_key
            .filter(|k| !k.trim().is_empty())
            .or_else(|| {
                if is_canonical_provider_host(&provider, &base_url) {
                    resolve_provider_api_key(&provider).map(|(k, _)| k)
                } else {
                    None
                }
            })
            .unwrap_or_default();

        if effective_key.trim().is_empty() && !provider.trim().eq_ignore_ascii_case("custom") {
            return Ok(LlmHealthResponse {
                reachable: false,
                provider: provider.clone(),
                model,
                available_models: vec![],
                error: Some(format!(
                    "No API key configured for '{provider}'. Save your key to OS Keychain first."
                )),
                model_context_lengths: std::collections::HashMap::new(),
                active_context_length: None,
            });
        }

        let client = OpenAiCompatProvider::new().map_err(|e| e.to_string())?;
        return match client
            .health_check_with_metadata(&provider, &base_url, &effective_key)
            .await
        {
            Ok((models, model_context_lengths)) => {
                let active_context_length = model_context_lengths.get(&model).copied().or_else(|| {
                    let lower = model.trim().to_ascii_lowercase();
                    model_context_lengths
                        .iter()
                        .find(|(k, _)| k.to_ascii_lowercase() == lower)
                        .map(|(_, &v)| v)
                });
                Ok(LlmHealthResponse {
                    reachable: true,
                    provider,
                    model,
                    available_models: models,
                    error: None,
                    model_context_lengths,
                    active_context_length,
                })
            }
            Err(err) => Ok(LlmHealthResponse {
                reachable: false,
                provider,
                model,
                available_models: vec![],
                error: Some(err.to_string()),
                model_context_lengths: std::collections::HashMap::new(),
                active_context_length: None,
            }),
        };
    }

    Ok(LlmHealthResponse {
        reachable: false,
        provider: provider.clone(),
        model,
        available_models: vec![],
        error: Some(format!("Provider '{provider}' is not supported.")),
        model_context_lengths: std::collections::HashMap::new(),
        active_context_length: None,
    })
}

#[tauri::command]
async fn llm_test_connection(
    provider: String,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<LlmHealthResponse, String> {
    run_provider_health(provider, base_url, model, api_key).await
}

#[tauri::command]
async fn llm_health() -> Result<LlmHealthResponse, String> {
    let dir = resolve_config_dir();
    let (raw_cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let cfg = with_resolved_api_key(&raw_cfg);
    let key = if cfg.llm.api_key.trim().is_empty() {
        None
    } else {
        Some(cfg.llm.api_key.clone())
    };
    run_provider_health(cfg.llm.provider, cfg.llm.base_url, cfg.llm.model, key).await
}

fn sanitize_chat_context(
    context: Option<ChatContextPayload>,
    active_root: Option<&Path>,
) -> Option<ChatContextPayload> {
    let mut ctx = context?;
    if let Some(fp) = ctx.file_path.clone() {
        let trimmed = fp.trim();
        if !trimmed.is_empty() {
            match active_root {
                Some(root) => match resolve_inside_workspace(root, Path::new(trimmed), false) {
                    Ok((_, rel)) => {
                        // Expose only the project-relative path, never full OS user paths.
                        ctx.file_path = Some(rel);
                    }
                    Err(_) => {
                        // File is outside the open workspace or protected (e.g. config.json, .env):
                        // strip its code and path while preserving Active To-Dos / terminal context.
                        ctx.file_path = None;
                        ctx.file_name = String::new();
                        ctx.selected_text = None;
                        ctx.surrounding_code = None;
                    }
                },
                None => {
                    ctx.file_path = None;
                    ctx.file_name = String::new();
                    ctx.selected_text = None;
                    ctx.surrounding_code = None;
                }
            }
        }
    }
    if let Some(root) = active_root {
        ctx.extra_files = ctx
            .extra_files
            .into_iter()
            .filter_map(|p| {
                resolve_inside_workspace(root, Path::new(&p), false)
                    .ok()
                    .map(|(_, rel)| rel)
            })
            .collect();
    } else {
        ctx.extra_files.clear();
    }
    Some(ctx)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedEditResponse {
    pub full_path: String,
    pub relative_path: String,
}

#[tauri::command]
fn agent_apply_edit(
    app: AppHandle,
    ws_state: State<'_, ActiveWorkspaceState>,
    preview_state: State<'_, LivePreviewState>,
    path: String,
    new_content: String,
) -> Result<AppliedEditResponse, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("No active workspace folder open.".into());
    };
    let (safe_path, rel) =
        resolve_inside_workspace(&root, Path::new(&path), false).map_err(|e| e.to_string())?;
    write_text_file(&safe_path, &new_content).map_err(|e| e.to_string())?;
    preview_state.notify_path(&rel);
    let _ = app.emit("preview:changed", &rel);
    Ok(AppliedEditResponse {
        full_path: safe_path.to_string_lossy().into_owned(),
        relative_path: rel,
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn agent_resolve_edit(
    app: AppHandle,
    ws_state: State<'_, ActiveWorkspaceState>,
    approvals: State<'_, AgentApprovalState>,
    preview_state: State<'_, LivePreviewState>,
    edit_id: String,
    approved: bool,
    path: String,
    new_content: String,
    action_kind: Option<String>,
) -> Result<Option<AppliedEditResponse>, String> {
    let is_command = action_kind
        .as_deref()
        .map(|k| k.eq_ignore_ascii_case("command"))
        .unwrap_or(false);
    if approved {
        if is_command {
            approvals.resolve(&edit_id, EditDecision::Approve);
            return Ok(None);
        }
        let Some(root) = ws_state.get_root() else {
            approvals.resolve(&edit_id, EditDecision::Reject);
            return Err("No active workspace folder open.".into());
        };
        let (safe_path, rel) =
            resolve_inside_workspace(&root, Path::new(&path), false).map_err(|e| e.to_string())?;
        write_text_file(&safe_path, &new_content).map_err(|e| e.to_string())?;
        preview_state.notify_path(&rel);
        let _ = app.emit("preview:changed", &rel);
        approvals.resolve(&edit_id, EditDecision::Approve);
        Ok(Some(AppliedEditResponse {
            full_path: safe_path.to_string_lossy().into_owned(),
            relative_path: rel,
        }))
    } else {
        approvals.resolve(&edit_id, EditDecision::Reject);
        Ok(None)
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn chat_send(
    app: AppHandle,
    state: State<'_, LlmState>,
    ws_state: State<'_, ActiveWorkspaceState>,
    approvals: State<'_, AgentApprovalState>,
    preview_state: State<'_, LivePreviewState>,
    mcp_state: State<'_, mcp::McpClientState>,
    request_id: String,
    messages: Vec<ChatMessage>,
    context: Option<ChatContextPayload>,
    mode: Option<String>,
    permission: Option<String>,
) -> Result<Vec<String>, String> {
    let dir = resolve_config_dir();
    let (raw_cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let cfg = with_resolved_api_key(&raw_cfg);

    let active_root = ws_state.get_root();
    let safe_context = sanitize_chat_context(context, active_root.as_deref());
    let is_coder = mode
        .as_deref()
        .map(|m| m.trim().eq_ignore_ascii_case("coder"))
        .unwrap_or(false);

    if is_coder {
        let cancel_flag = state.register(&request_id);
        let perm = agent::AgentPermission::from_opt(permission.as_deref());
        let res = agent::run_coder_agent(
            &app,
            &cfg,
            active_root.as_deref(),
            &request_id,
            &messages,
            safe_context.as_ref(),
            cancel_flag,
            &approvals,
            &preview_state,
            &mcp_state,
            perm,
        )
        .await;
        approvals.cancel_request(&request_id);
        state.finish(&request_id);

        match res {
            Ok((final_text, touched, usage)) => {
                let mut merged = collect_context_files(safe_context.as_ref());
                for f in touched {
                    if !merged.contains(&f) {
                        merged.push(f);
                    }
                }
                let _ = app.emit(
                    "llm://chunk",
                    LlmChunkEvent {
                        request_id,
                        delta: final_text,
                        done: true,
                        error: None,
                        context_files: merged.clone(),
                        usage,
                    },
                );
                return Ok(merged);
            }
            Err(err_msg) => {
                let _ = app.emit(
                    "llm://chunk",
                    LlmChunkEvent {
                        request_id,
                        delta: String::new(),
                        done: true,
                        error: Some(err_msg.clone()),
                        context_files: collect_context_files(safe_context.as_ref()),
                        usage: None,
                    },
                );
                return Err(err_msg);
            }
        }
    }

    let is_creator = mode
        .as_deref()
        .map(|m| m.trim().eq_ignore_ascii_case("creator"))
        .unwrap_or(false);
    let system_prompt = if is_creator {
        build_creator_system_prompt(&cfg.editor.chat_language)
    } else {
        build_system_prompt(&cfg.editor.chat_language, safe_context.as_ref())
    };
    let context_files = collect_context_files(safe_context.as_ref());

    let mut full_messages = Vec::with_capacity(messages.len() + 1);
    full_messages.push(ChatMessage {
        role: "system".into(),
        content: system_prompt,
    });
    full_messages.extend(messages);

    let provider = create_provider(&cfg.llm.provider).map_err(|e| e.to_string())?;
    let cancel_flag = state.register(&request_id);

    let app_for_stream = app.clone();
    let req_id_stream = request_id.clone();
    let ctx_files_stream = context_files.clone();

    let stream_res = provider
        .stream_chat(
            &cfg.llm,
            &full_messages,
            cancel_flag,
            Box::new(move |delta| {
                let _ = app_for_stream.emit(
                    "llm://chunk",
                    LlmChunkEvent {
                        request_id: req_id_stream.clone(),
                        delta,
                        done: false,
                        error: None,
                        context_files: ctx_files_stream.clone(),
                        usage: None,
                    },
                );
            }),
        )
        .await;

    state.finish(&request_id);

    match stream_res {
        Ok(usage) => {
            let _ = app.emit(
                "llm://chunk",
                LlmChunkEvent {
                    request_id,
                    delta: String::new(),
                    done: true,
                    error: None,
                    context_files: context_files.clone(),
                    usage,
                },
            );
            Ok(context_files)
        }
        Err(err) => {
            let err_msg = err.to_string();
            let _ = app.emit(
                "llm://chunk",
                LlmChunkEvent {
                    request_id,
                    delta: String::new(),
                    done: true,
                    error: Some(err_msg.clone()),
                    context_files,
                    usage: None,
                },
            );
            Err(err_msg)
        }
    }
}

#[tauri::command]
fn chat_cancel(
    state: State<'_, LlmState>,
    approvals: State<'_, AgentApprovalState>,
    request_id: String,
) -> bool {
    approvals.cancel_request(&request_id);
    state.cancel(&request_id)
}

#[tauri::command]
fn compute_diff(file_name: String, old_content: String, new_content: String) -> DiffSummary {
    compute_unified_diff(&file_name, &old_content, &new_content)
}

#[tauri::command]
async fn todo_generate_plan(
    ws_state: State<'_, ActiveWorkspaceState>,
    goal: String,
    doc_paths: Vec<String>,
) -> Result<(Vec<AtomicTask>, Vec<String>), String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));

    let active_root = ws_state.get_root();
    let mut docs_bundle = String::new();
    let mut read_names = Vec::new();
    for path_str in &doc_paths {
        let Some(root) = active_root.as_deref() else {
            continue;
        };
        let Ok((safe_path, _rel)) = resolve_inside_workspace(root, Path::new(path_str), false) else {
            continue;
        };
        let path = safe_path.as_path();
        if let Ok(content) = read_text_file(path) {
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(path_str)
                .to_string();
            read_names.push(name.clone());
            let clipped: String = content.chars().take(6000).collect();
            docs_bundle.push_str(&format!("\n--- {name} ---\n{clipped}\n"));
        }
    }

    let prompt = build_plan_generation_prompt(&goal, &docs_bundle, &cfg.editor.chat_language);
    let raw = run_oneshot_llm(&cfg, prompt).await?;
    let tasks = parse_tasks_from_llm(&raw)?;
    Ok((tasks, read_names))
}

#[tauri::command]
async fn todo_sync_with_diff(
    tasks: Vec<AtomicTask>,
    file_name: String,
    old_content: String,
    new_content: String,
) -> Result<DiffSyncResult, String> {
    let summary = compute_unified_diff(&file_name, &old_content, &new_content);
    if !summary.has_changes {
        return Ok(DiffSyncResult {
            completed_task_ids: vec![],
            completed_subtask_ids: vec![],
            feedback: String::new(),
        });
    }

    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let prompt = build_diff_sync_prompt(&tasks, &summary.unified_diff, &cfg.editor.chat_language);
    let raw = run_oneshot_llm(&cfg, prompt).await?;
    parse_diff_sync_result(&raw)
}

#[tauri::command]
async fn todo_split_stuck_task(
    task: AtomicTask,
    current_snippet: Option<String>,
) -> Result<Vec<AtomicSubtask>, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));

    if task.split_count >= cfg.timers.max_sub_splits_per_task {
        return Err(format!(
            "Maximum sub-splits ({}) reached for this task.",
            cfg.timers.max_sub_splits_per_task
        ));
    }

    let prompt =
        build_stuck_split_prompt(&task, current_snippet.as_deref(), &cfg.editor.chat_language);
    let raw = run_oneshot_llm(&cfg, prompt).await?;
    parse_subtasks_from_llm(&task.id, task.split_count + 1, &raw)
}

#[tauri::command]
async fn extensions_fetch_registry(
    registry_url_override: Option<String>,
) -> Result<RegistryIndex, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let url = registry_url_override.unwrap_or(cfg.extensions.registry_url);
    fetch_registry(&url, &cfg.extensions.trusted_hosts).await
}

#[tauri::command]
fn extensions_get_statuses(extensions: Vec<ExtensionEntry>) -> Vec<ExtensionStatus> {
    get_extension_statuses(&extensions, &default_toolchains_root())
}

#[tauri::command]
async fn extensions_install(
    app: AppHandle,
    state: State<'_, ExtensionInstallState>,
    extension: ExtensionEntry,
) -> Result<InstalledRecord, String> {
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).unwrap_or_else(|_| (AppConfig::default(), dir));
    let cancel_flag = state.register(&extension.id);
    let app_for_events = app.clone();
    let res = install_extension_with_progress(
        &extension,
        &default_toolchains_root(),
        &cfg.extensions.trusted_hosts,
        cfg.extensions.auto_add_user_path,
        cancel_flag,
        move |evt| {
            let _ = app_for_events.emit("extensions://progress", evt);
        },
    )
    .await;
    state.finish(&extension.id);
    res
}

#[tauri::command]
fn extensions_cancel_install(state: State<'_, ExtensionInstallState>, id: String) -> bool {
    state.cancel(&id)
}

#[tauri::command]
fn extensions_uninstall(id: String) -> Result<(), String> {
    uninstall_extension(&id, &default_toolchains_root())
}

#[tauri::command]
fn extensions_get_all_settings() -> Result<AllExtensionSettings, String> {
    load_all_extension_settings(&default_extension_settings_path())
}

#[tauri::command]
fn extensions_get_settings(id: String) -> Result<ExtensionSettingsMap, String> {
    get_extension_settings(&id, &default_extension_settings_path())
}

#[tauri::command]
fn extensions_set_settings(
    id: String,
    settings: ExtensionSettingsMap,
) -> Result<ExtensionSettingsMap, String> {
    set_extension_settings(&id, settings, &default_extension_settings_path())
}

#[tauri::command]
fn extensions_reset_settings(id: String) -> Result<(), String> {
    reset_extension_settings(&id, &default_extension_settings_path())
}


#[tauri::command]
async fn preview_start(
    ws_state: State<'_, ActiveWorkspaceState>,
    preview_state: State<'_, LivePreviewState>,
    initial_file: Option<String>,
) -> Result<LivePreviewInfo, String> {
    let Some(root) = ws_state.get_root() else {
        return Err("Open a workspace folder before starting Live Preview.".into());
    };
    preview_state.start(root, initial_file).await
}

#[tauri::command]
fn preview_stop(preview_state: State<'_, LivePreviewState>) -> Result<(), String> {
    preview_state.stop();
    Ok(())
}

#[tauri::command]
fn preview_notify_change(
    preview_state: State<'_, LivePreviewState>,
    path: String,
) -> Result<(), String> {
    preview_state.notify_path(&path);
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| "Only valid local preview URLs (127.0.0.1 or localhost) can be opened.".to_string())?;
    let scheme_ok = parsed.scheme() == "http" || parsed.scheme() == "https";
    let auth_empty = parsed.username().is_empty() && parsed.password().is_none();
    let host_ok = matches!(
        parsed.host_str(),
        Some(h) if h.eq_ignore_ascii_case("127.0.0.1") || h.eq_ignore_ascii_case("localhost")
    );
    if !(scheme_ok && auth_empty && host_ok && parsed.port_or_known_default().is_some()) {
        return Err("Only local preview URLs (127.0.0.1 or localhost) can be opened.".into());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
async fn lsp_did_open(
    app: AppHandle,
    lsp_state: State<'_, LspManager>,
    ws_state: State<'_, ActiveWorkspaceState>,
    language_id: String,
    file_path: String,
    content: String,
) -> Result<LspServerStatus, String> {
    let target = PathBuf::from(&file_path);
    let root_dir = ws_state
        .get_root()
        .or_else(|| target.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));
    Ok(lsp_state
        .did_open(&language_id, &target, &content, &root_dir, app)
        .await)
}

#[tauri::command]
fn lsp_did_change(
    lsp_state: State<'_, LspManager>,
    file_path: String,
    content: String,
) -> Result<(), String> {
    lsp_state.did_change(Path::new(&file_path), &content)
}

#[tauri::command]
fn lsp_did_save(
    lsp_state: State<'_, LspManager>,
    file_path: String,
    content: String,
) -> Result<(), String> {
    lsp_state.did_save(Path::new(&file_path), &content)
}

#[tauri::command]
fn lsp_did_close(
    lsp_state: State<'_, LspManager>,
    file_path: String,
) -> Result<(), String> {
    lsp_state.did_close(Path::new(&file_path))
}

#[tauri::command]
async fn lsp_completion(
    lsp_state: State<'_, LspManager>,
    file_path: String,
    line: u32,
    character: u32,
) -> Result<Vec<LspCompletionItem>, String> {
    lsp_state.completion(Path::new(&file_path), line, character).await
}

#[tauri::command]
async fn lsp_hover(
    lsp_state: State<'_, LspManager>,
    file_path: String,
    line: u32,
    character: u32,
) -> Result<Option<LspHoverResult>, String> {
    lsp_state.hover(Path::new(&file_path), line, character).await
}

#[tauri::command]
async fn lsp_definition(
    lsp_state: State<'_, LspManager>,
    file_path: String,
    line: u32,
    character: u32,
) -> Result<Vec<LspLocation>, String> {
    lsp_state.definition(Path::new(&file_path), line, character).await
}

#[tauri::command]
fn lsp_status(lsp_state: State<'_, LspManager>) -> Vec<LspServerStatus> {
    lsp_state.list_statuses()
}

#[tauri::command]
fn lsp_restart(lsp_state: State<'_, LspManager>, language_id: String) {
    lsp_state.restart_language(&language_id);
}

#[tauri::command]
fn lsp_shutdown_all(lsp_state: State<'_, LspManager>) {
    lsp_state.shutdown_all();
}

#[tauri::command]
fn git_status(ws_state: State<'_, ActiveWorkspaceState>) -> Result<GitStatusResult, String> {
    let Some(root) = ws_state.get_root() else {
        return Ok(GitStatusResult {
            git_available: true,
            is_repo: false,
            repo_root: None,
            branch: String::new(),
            upstream: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
        });
    };
    Ok(git::git_status(&root))
}

#[tauri::command]
fn git_init(ws_state: State<'_, ActiveWorkspaceState>) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_init(&root)
}

#[tauri::command]
fn git_diff(
    ws_state: State<'_, ActiveWorkspaceState>,
    path: String,
    staged: bool,
) -> Result<GitDiffResult, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_diff(&root, &path, staged)
}

#[tauri::command]
fn git_stage(
    ws_state: State<'_, ActiveWorkspaceState>,
    paths: Vec<String>,
) -> Result<(), String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_stage(&root, &paths)
}

#[tauri::command]
fn git_stage_all(ws_state: State<'_, ActiveWorkspaceState>) -> Result<(), String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_stage_all(&root)
}

#[tauri::command]
fn git_unstage(
    ws_state: State<'_, ActiveWorkspaceState>,
    paths: Vec<String>,
) -> Result<(), String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_unstage(&root, &paths)
}

#[tauri::command]
fn git_unstage_all(ws_state: State<'_, ActiveWorkspaceState>) -> Result<(), String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_unstage_all(&root)
}

#[tauri::command]
fn git_discard(
    ws_state: State<'_, ActiveWorkspaceState>,
    path: String,
    untracked: bool,
) -> Result<(), String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_discard(&root, &path, untracked)
}

#[tauri::command]
fn git_commit(
    ws_state: State<'_, ActiveWorkspaceState>,
    message: String,
) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_commit(&root, &message)
}

#[tauri::command]
fn git_branches(ws_state: State<'_, ActiveWorkspaceState>) -> Result<Vec<GitBranchInfo>, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_branches(&root)
}

#[tauri::command]
fn git_checkout(
    ws_state: State<'_, ActiveWorkspaceState>,
    branch: String,
    create: bool,
) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_checkout(&root, &branch, create)
}

#[tauri::command]
fn git_pull(ws_state: State<'_, ActiveWorkspaceState>) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_pull(&root)
}

#[tauri::command]
fn git_push(ws_state: State<'_, ActiveWorkspaceState>) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_push(&root)
}

#[tauri::command]
fn git_fetch(ws_state: State<'_, ActiveWorkspaceState>) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_fetch(&root)
}

#[tauri::command]
fn git_log(
    ws_state: State<'_, ActiveWorkspaceState>,
    limit: Option<usize>,
) -> Result<Vec<GitCommitEntry>, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    git::git_log(&root, limit.unwrap_or(15))
}

#[tauri::command]
async fn git_generate_commit_message(
    ws_state: State<'_, ActiveWorkspaceState>,
) -> Result<String, String> {
    let root = ws_state.get_root().ok_or("No active workspace folder open.")?;
    let diff = git::git_diff_for_commit_message(&root)?;
    let dir = resolve_config_dir();
    let (cfg, _) = load_or_init_config(&dir).map_err(|e| e.to_string())?;
    let resolved = with_resolved_api_key(&cfg);
    let provider = create_provider(&resolved.llm.provider).map_err(|e| e.to_string())?;
    let messages = vec![
        ChatMessage {
            role: "system".into(),
            content: "You generate a single concise Conventional Commits subject line (max 72 chars, e.g. 'feat: add user login validation'). Output ONLY the single commit message line with no quotes, markdown, or extra text.".into(),
        },
        ChatMessage {
            role: "user".into(),
            content: format!("Generate a commit message for this git diff:

{}", diff),
        },
    ];
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let mut collected = String::new();
    provider
        .stream_chat(
            &resolved.llm,
            &messages,
            cancel_flag,
            Box::new(|delta| collected.push_str(&delta)),
        )
        .await
        .map_err(|e| e.to_string())?;
    let first_line = collected
        .lines()
        .map(|l| l.trim().trim_matches('`').trim_matches('"'))
        .find(|l| !l.is_empty())
        .unwrap_or("chore: update workspace files")
        .to_string();
    Ok(first_line)
}



#[tauri::command]
fn plugins_load_state() -> Result<plugins::PluginPersistenceState, String> {
    plugins::load_plugin_state()
}

#[tauri::command]
fn plugins_set_enabled(
    plugin_id: String,
    enabled: bool,
    is_optional: bool,
) -> Result<plugins::PluginPersistenceState, String> {
    plugins::set_plugin_enabled(&plugin_id, enabled, is_optional)
}

#[tauri::command]
fn plugins_save_custom(
    plugin_id: String,
    manifest: serde_json::Value,
) -> Result<plugins::PluginPersistenceState, String> {
    plugins::save_custom_plugin(&plugin_id, manifest)
}

#[tauri::command]
fn plugins_delete_custom(plugin_id: String) -> Result<plugins::PluginPersistenceState, String> {
    plugins::delete_custom_plugin(&plugin_id)
}

#[tauri::command]
fn themes_load_state() -> Result<themes::ThemePersistenceState, String> {
    themes::load_theme_state()
}

#[tauri::command]
fn themes_set_active(theme_id: String) -> Result<themes::ThemePersistenceState, String> {
    themes::set_active_theme(&theme_id)
}

#[tauri::command]
fn themes_save_custom(
    theme_id: String,
    manifest: serde_json::Value,
    activate: bool,
) -> Result<themes::ThemePersistenceState, String> {
    themes::save_custom_theme(&theme_id, manifest, activate)
}

#[tauri::command]
fn themes_delete_custom(theme_id: String) -> Result<themes::ThemePersistenceState, String> {
    themes::delete_custom_theme(&theme_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]

#[tauri::command]
fn repo_index_build(
    workspace_path: String,
    index_state: tauri::State<'_, repo_index::RepoIndexState>,
) -> Result<repo_index::RepoIndexStats, String> {
    let root = std::path::PathBuf::from(workspace_path.trim());
    if !root.exists() || !root.is_dir() {
        return Err("Workspace path does not exist or is not a directory".to_string());
    }
    let cfg = config::load_or_init_config(&resolve_config_dir()).map(|(c, _)| c).unwrap_or_default();
    repo_index::build_or_refresh_index(&index_state, &root, &cfg)
}

#[tauri::command]
fn repo_index_query(
    workspace_path: String,
    query: String,
    active_file: Option<String>,
    open_files: Vec<String>,
    token_budget: Option<usize>,
    index_state: tauri::State<'_, repo_index::RepoIndexState>,
) -> Result<repo_index::SmartContextResult, String> {
    let root = std::path::PathBuf::from(workspace_path.trim());
    if !root.exists() || !root.is_dir() {
        return Err("Workspace path does not exist or is not a directory".to_string());
    }
    let cfg = config::load_or_init_config(&resolve_config_dir()).map(|(c, _)| c).unwrap_or_default();
    repo_index::query_smart_context(
        &index_state,
        &root,
        &cfg,
        &query,
        active_file.as_deref(),
        &open_files,
        None,
        token_budget.unwrap_or(1_200),
    )
}


#[tauri::command]
async fn dap_list_adapters() -> Result<Vec<dap::DapAdapterInfo>, String> {
    tauri::async_runtime::spawn_blocking(dap::discover_dap_adapters)
        .await
        .map_err(|e| format!("DAP adapter discovery failed: {e}"))
}

#[tauri::command]
async fn detect_toolchains() -> Result<Vec<dap::ToolchainStatus>, String> {
    tauri::async_runtime::spawn_blocking(dap::detect_installed_toolchains)
        .await
        .map_err(|e| format!("Toolchain detection failed: {e}"))
}

#[tauri::command]
fn dap_load_launch_configs(ws_state: State<'_, ActiveWorkspaceState>) -> dap::DapLaunchConfigState {
    let root = ws_state.get_root().unwrap_or_else(|| PathBuf::from("."));
    dap::load_launch_configs(&root)
}

#[tauri::command]
fn dap_init_launch_json(
    ws_state: State<'_, ActiveWorkspaceState>,
) -> Result<dap::DapLaunchConfigState, String> {
    let root = ws_state.get_root().unwrap_or_else(|| PathBuf::from("."));
    dap::init_launch_json(&root)
}

#[tauri::command]
async fn dap_install_adapter(adapter_id: String) -> Result<dap::DapInstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || dap::install_dap_adapter(&adapter_id))
        .await
        .map_err(|e| format!("DAP adapter installation failed: {e}"))
}

#[tauri::command]
async fn dap_set_exception_breakpoints(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    filters: Vec<String>,
) -> Result<(), String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.set_exception_breakpoints(&session_id, &filters)
    })
    .await
    .map_err(|e| format!("DAP exception breakpoints failed: {e}"))?
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn dap_start_session(
    app: AppHandle,
    ws_state: State<'_, ActiveWorkspaceState>,
    dap_manager: State<'_, dap::DapManager>,
    program: String,
    language: String,
    breakpoints: Vec<dap::DapFileBreakpoints>,
    exception_filters: Option<Vec<String>>,
    launch_config: Option<dap::DapLaunchConfig>,
) -> Result<dap::DapStartResponse, String> {
    let root = ws_state
        .get_root()
        .unwrap_or_else(|| PathBuf::from("."));
    let filters = exception_filters.unwrap_or_default();
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.start_session(
            app,
            &root,
            &program,
            &language,
            &breakpoints,
            &filters,
            launch_config.as_ref(),
        )
    })
    .await
    .map_err(|e| format!("DAP start session failed: {e}"))?
}

#[tauri::command]
async fn dap_set_breakpoints(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    file_path: String,
    breakpoints: Vec<dap::DapBreakpointInput>,
) -> Result<Vec<dap::DapBreakpointResult>, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.set_breakpoints(&session_id, &file_path, &breakpoints)
    })
    .await
    .map_err(|e| format!("DAP set breakpoints failed: {e}"))?
}

#[tauri::command]
async fn dap_control(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    action: String,
    thread_id: Option<u64>,
) -> Result<(), String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.control(&session_id, &action, thread_id.unwrap_or(1))
    })
    .await
    .map_err(|e| format!("DAP control failed: {e}"))?
}

#[tauri::command]
async fn dap_get_state(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    thread_id: Option<u64>,
) -> Result<dap::DapStateSnapshot, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || mgr.get_state(&session_id, thread_id))
        .await
        .map_err(|e| format!("DAP get state failed: {e}"))?
}

#[tauri::command]
async fn dap_get_variables(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    variables_reference: u64,
) -> Result<Vec<dap::DapVariable>, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.get_variables(&session_id, variables_reference)
    })
    .await
    .map_err(|e| format!("DAP get variables failed: {e}"))?
}

#[tauri::command]
async fn dap_set_variable(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    variables_reference: u64,
    name: String,
    value: String,
) -> Result<dap::DapEvaluateResult, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.set_variable(&session_id, variables_reference, &name, &value)
    })
    .await
    .map_err(|e| format!("DAP set variable failed: {e}"))?
}

#[tauri::command]
async fn dap_evaluate(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    expression: String,
    frame_id: Option<u64>,
    context: Option<String>,
) -> Result<dap::DapEvaluateResult, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.evaluate(&session_id, &expression, frame_id, context.as_deref())
    })
    .await
    .map_err(|e| format!("DAP evaluate failed: {e}"))?
}

#[tauri::command]
async fn dap_disassemble(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    memory_reference: String,
    instruction_count: Option<u32>,
) -> Result<Vec<dap::DapDisassembledInstruction>, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.disassemble(&session_id, &memory_reference, instruction_count.unwrap_or(16))
    })
    .await
    .map_err(|e| format!("DAP disassemble failed: {e}"))?
}

#[tauri::command]
async fn dap_read_memory(
    dap_manager: State<'_, dap::DapManager>,
    session_id: String,
    memory_reference: String,
    count: Option<u32>,
) -> Result<dap::DapMemoryReadResult, String> {
    let mgr = dap_manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        mgr.read_memory(&session_id, &memory_reference, count.unwrap_or(64))
    })
    .await
    .map_err(|e| format!("DAP read memory failed: {e}"))?
}

#[tauri::command]
fn mcp_list_servers(
    ws_state: State<'_, ActiveWorkspaceState>,
    mcp_state: State<'_, mcp::McpClientState>,
) -> Vec<mcp::McpServerStatus> {
    let root = ws_state.get_root();
    mcp_state.list_statuses(root.as_deref())
}

#[tauri::command]
fn mcp_save_server(
    ws_state: State<'_, ActiveWorkspaceState>,
    mcp_state: State<'_, mcp::McpClientState>,
    server: mcp::McpServerConfig,
) -> Result<Vec<mcp::McpServerStatus>, String> {
    let id = mcp::sanitize_mcp_id(&server.id);
    if id.is_empty() {
        return Err("Server ID must contain letters or numbers.".into());
    }
    if server.command.trim().is_empty() {
        return Err("Command cannot be empty.".into());
    }
    let root = ws_state.get_root();
    let mut list = mcp::load_mcp_configs(root.as_deref());
    let mut clean = server;
    clean.id = id.clone();
    if clean.name.trim().is_empty() {
        clean.name = id.clone();
    }
    if let Some(existing) = list.iter_mut().find(|s| s.id == id) {
        *existing = clean;
    } else {
        list.push(clean);
    }
    mcp::save_mcp_configs(root.as_deref(), &list)?;
    Ok(mcp_state.list_statuses(root.as_deref()))
}

#[tauri::command]
fn mcp_delete_server(
    ws_state: State<'_, ActiveWorkspaceState>,
    mcp_state: State<'_, mcp::McpClientState>,
    server_id: String,
) -> Result<Vec<mcp::McpServerStatus>, String> {
    mcp_state.disconnect_server(&server_id);
    let root = ws_state.get_root();
    let list: Vec<mcp::McpServerConfig> = mcp::load_mcp_configs(root.as_deref())
        .into_iter()
        .filter(|s| s.id != server_id)
        .collect();
    mcp::save_mcp_configs(root.as_deref(), &list)?;
    Ok(mcp_state.list_statuses(root.as_deref()))
}

#[tauri::command]
async fn mcp_connect_server(
    ws_state: State<'_, ActiveWorkspaceState>,
    mcp_state: State<'_, mcp::McpClientState>,
    server_id: String,
) -> Result<mcp::McpServerStatus, String> {
    let root = ws_state.get_root();
    let configs = mcp::load_mcp_configs(root.as_deref());
    let cfg = configs
        .into_iter()
        .find(|s| s.id == server_id)
        .ok_or_else(|| format!("MCP server '{server_id}' not found in mcp.json"))?;
    let state_clone = mcp_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state_clone.connect_server(&cfg, root.as_deref()))
        .await
        .map_err(|e| format!("MCP connect task failed: {e}"))?
}

#[tauri::command]
fn mcp_disconnect_server(
    mcp_state: State<'_, mcp::McpClientState>,
    server_id: String,
) {
    mcp_state.disconnect_server(&server_id);
}

#[tauri::command]
async fn mcp_call_tool(
    mcp_state: State<'_, mcp::McpClientState>,
    server_id: String,
    tool_name: String,
    arguments: serde_json::Value,
) -> Result<mcp::McpToolCallResult, String> {
    let state_clone = mcp_state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state_clone.call_tool(&server_id, &tool_name, arguments))
        .await
        .map_err(|e| format!("MCP call task failed: {e}"))?
}

pub fn run() {
    tauri::Builder::default()
        .manage(PtyState::default())
        .manage(LlmState::default())
        .manage(ExtensionInstallState::default())
        .manage(LaunchTargetState::from_env())
        .manage(ActiveWorkspaceState::default())
        .manage(AgentApprovalState::default())
        .manage(mcp::McpClientState::default())
        .manage(LivePreviewState::default())
        .manage(LspManager::new())
        .manage(repo_index::RepoIndexState::default())
        .manage(dap::DapManager::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_launch_target,
            updater_check,
            updater_install,
            load_config,
            save_config,
            list_workspace_files,
            search_workspace,
            read_file,
            write_file,
            create_folder,
            rename_entry,
            delete_entry,
            copy_entry,
            reveal_in_explorer,
            preview_start,
            preview_stop,
            preview_notify_change,
            open_external_url,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_kill,
            pty_set_active,
            run_target,
            stop_run,
            llm_health,
            llm_test_connection,
            llm_get_key_status,
            llm_set_api_key,
            llm_delete_api_key,
            chat_send,
            chat_cancel,
            agent_apply_edit,
            agent_resolve_edit,
            compute_diff,
            todo_generate_plan,
            todo_sync_with_diff,
            todo_split_stuck_task,
            extensions_fetch_registry,
            extensions_get_statuses,
            extensions_install,
            extensions_cancel_install,
            extensions_uninstall,
            extensions_get_all_settings,
            extensions_get_settings,
            extensions_set_settings,
            extensions_reset_settings,
            themes_load_state,
            themes_set_active,
            themes_save_custom,
            themes_delete_custom,
            repo_index_build,
            repo_index_query,
            dap_list_adapters,
            detect_toolchains,
            dap_load_launch_configs,
            dap_init_launch_json,
            dap_install_adapter,
            dap_set_exception_breakpoints,
            dap_start_session,
            dap_set_breakpoints,
            dap_control,
            dap_get_state,
            dap_get_variables,
            dap_set_variable,
            dap_evaluate,
            dap_disassemble,
            dap_read_memory,
            plugins_load_state,
            plugins_set_enabled,
            plugins_save_custom,
            plugins_delete_custom,
            lsp_did_open,
            lsp_did_change,
            lsp_did_save,
            lsp_did_close,
            lsp_completion,
            lsp_hover,
            lsp_definition,
            lsp_status,
            lsp_restart,
            lsp_shutdown_all,
            git_status,
            git_init,
            git_diff,
            git_stage,
            git_stage_all,
            git_unstage,
            git_unstage_all,
            git_discard,
            git_commit,
            git_branches,
            git_checkout,
            git_pull,
            git_push,
            git_fetch,
            git_log,
            git_generate_commit_message,
            mcp_list_servers,
            mcp_save_server,
            mcp_delete_server,
            mcp_connect_server,
            mcp_disconnect_server,
            mcp_call_tool
        ])
        .run(tauri::generate_context!())
        .expect("error while running Buz IDE");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn copies_directories_recursively_and_resolves_unique_copy_targets() {
        let dir = tempdir().unwrap();
        let src = dir.path().join("src_dir");
        std::fs::create_dir_all(src.join("nested")).unwrap();
        std::fs::write(src.join("a.txt"), "alpha").unwrap();
        std::fs::write(src.join("nested/b.txt"), "beta").unwrap();

        let dst = dir.path().join("dst_dir");
        copy_dir_recursive(&src, &dst).unwrap();
        assert_eq!(std::fs::read_to_string(dst.join("a.txt")).unwrap(), "alpha");
        assert_eq!(std::fs::read_to_string(dst.join("nested/b.txt")).unwrap(), "beta");

        let file = dir.path().join("notes.txt");
        assert_eq!(resolve_unique_copy_target(dir.path(), "notes.txt", false), file);

        std::fs::write(&file, "1").unwrap();
        let copy1 = resolve_unique_copy_target(dir.path(), "notes.txt", false);
        assert_eq!(copy1.file_name().unwrap(), "notes copy.txt");

        std::fs::write(&copy1, "2").unwrap();
        let copy2 = resolve_unique_copy_target(dir.path(), "notes.txt", false);
        assert_eq!(copy2.file_name().unwrap(), "notes copy 2.txt");

        let dir_copy = resolve_unique_copy_target(dir.path(), "src_dir", true);
        assert_eq!(dir_copy.file_name().unwrap(), "src_dir copy");
    }

    #[test]
    fn sanitizes_chat_context_against_workspace_escapes_and_secrets() {
        let dir = tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let valid_file = root.join("app.ts");
        let secret_file = root.join(".env");
        std::fs::write(&valid_file, "const x = 1;").unwrap();
        std::fs::write(&secret_file, "API_KEY=secret").unwrap();

        // Valid workspace file is converted to relative path
        let ok_ctx = ChatContextPayload {
            file_path: Some(valid_file.to_string_lossy().into_owned()),
            file_name: "app.ts".into(),
            language: "typescript".into(),
            line: Some(1),
            col: Some(1),
            selected_text: Some("const x = 1;".into()),
            surrounding_code: Some("const x = 1;".into()),
            extra_files: vec![
                valid_file.to_string_lossy().into_owned(),
                secret_file.to_string_lossy().into_owned(),
                "/etc/passwd".into(),
            ],
            active_todos: Some("1. Build".into()),
            terminal_output: None,
            repo_map_context: None,
        };
        let sanitized = sanitize_chat_context(Some(ok_ctx), Some(&root)).unwrap();
        assert_eq!(sanitized.file_path.as_deref(), Some("app.ts"));
        assert_eq!(sanitized.extra_files, vec!["app.ts".to_string()]);
        assert_eq!(sanitized.active_todos.as_deref(), Some("1. Build"));

        // Secret .env file is stripped completely while preserving active_todos
        let secret_ctx = ChatContextPayload {
            file_path: Some(secret_file.to_string_lossy().into_owned()),
            file_name: ".env".into(),
            language: "".into(),
            line: None,
            col: None,
            selected_text: Some("API_KEY=secret".into()),
            surrounding_code: Some("API_KEY=secret".into()),
            extra_files: vec![],
            active_todos: Some("keep me".into()),
            terminal_output: None,
            repo_map_context: None,
        };
        let stripped = sanitize_chat_context(Some(secret_ctx), Some(&root)).unwrap();
        assert!(stripped.file_path.is_none());
        assert!(stripped.selected_text.is_none());
        assert!(stripped.surrounding_code.is_none());
        assert_eq!(stripped.active_todos.as_deref(), Some("keep me"));

        // No active workspace strips paths and extra_files
        let no_root = sanitize_chat_context(Some(stripped), None).unwrap();
        assert!(no_root.extra_files.is_empty());
    }

    #[test]
    fn open_external_url_rejects_non_localhost_urls() {
        assert!(open_external_url("https://evil.example.com".into()).is_err());
        assert!(open_external_url("javascript:alert(1)".into()).is_err());
        assert!(open_external_url("file:///etc/passwd".into()).is_err());
        assert!(open_external_url("".into()).is_err());
    }

    #[test]
    fn compute_diff_command_returns_unified_diff_summary() {
        let diff = compute_diff("a.rs".into(), "let a = 1;\n".into(), "let a = 2;\n".into());
        assert!(diff.has_changes);
        assert_eq!(diff.added_lines, 1);
        assert_eq!(diff.removed_lines, 1);
    }
}
