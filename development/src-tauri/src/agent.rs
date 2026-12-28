use crate::config::{AppConfig, LlmConfig};
use crate::diff::compute_unified_diff;
use crate::hashline::{apply_hashline_edits, format_hashlined_slice, HashlineEditOp};
use crate::mcp::{mcp_tool_wire_name, parse_mcp_tool_wire_name, McpClientState, McpToolInfo};
use crate::llm::openai_compat::normalize_model_for_wire;
use crate::llm::{is_openai_compat_provider, ChatContextPayload, ChatMessage, LlmError, LlmUsage};
use crate::preview::LivePreviewState;
use crate::workspace::{
    is_protected_workspace_path, list_workspace_tree, read_text_file, resolve_inside_workspace,
    write_text_file, FileNode,
};
use ignore::WalkBuilder;
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;

const MAX_AGENT_ITERATIONS: usize = 25;
const MAX_LIST_ENTRIES: usize = 250;
const MAX_FIND_ENTRIES: usize = 150;
const MAX_SEARCH_HITS: usize = 60;
const MAX_READ_LINES: usize = 400;
const MAX_SEARCH_FILE_BYTES: u64 = 512 * 1024;
const MAX_COMMAND_OUTPUT_CHARS: usize = 10_000;
const COMPACT_THRESHOLD_CHARS: usize = 48_000;

/// Workspace-scoped permission mode for Buz Coder.
/// All three modes remain strictly confined inside the opened workspace root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentPermission {
    /// Read, search, and map the workspace only; no file writes or commands.
    ReadOnly,
    /// Read/write/run inside the workspace with explicit user approval on every write or command.
    ReadWrite,
    /// Full access strictly inside the workspace: auto-applies edits and runs workspace commands without pausing.
    FullAccess,
}

impl AgentPermission {
    pub fn from_opt(raw: Option<&str>) -> Self {
        match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
            Some("read_only") | Some("readonly") | Some("read") => Self::ReadOnly,
            Some("full_access") | Some("fullaccess") | Some("full") => Self::FullAccess,
            _ => Self::ReadWrite,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EditDecision {
    Approve,
    Reject,
}

#[derive(Default)]
pub struct AgentApprovalState {
    pending: Mutex<HashMap<String, (String, oneshot::Sender<EditDecision>)>>,
}

impl AgentApprovalState {
    pub fn register(&self, request_id: &str, edit_id: &str) -> oneshot::Receiver<EditDecision> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut map) = self.pending.lock() {
            map.insert(edit_id.to_string(), (request_id.to_string(), tx));
        }
        rx
    }

    pub fn resolve(&self, edit_id: &str, decision: EditDecision) -> bool {
        let entry = self
            .pending
            .lock()
            .ok()
            .and_then(|mut map| map.remove(edit_id));
        if let Some((_, tx)) = entry {
            let _ = tx.send(decision);
            return true;
        }
        false
    }

    pub fn cancel_request(&self, request_id: &str) {
        if let Ok(mut map) = self.pending.lock() {
            let keys: Vec<String> = map
                .iter()
                .filter(|(_, (req_id, _))| req_id == request_id)
                .map(|(k, _)| k.clone())
                .collect();
            for k in keys {
                if let Some((_, tx)) = map.remove(&k) {
                    let _ = tx.send(EditDecision::Reject);
                }
            }
        }
    }

    pub fn cleanup(&self, edit_id: &str) {
        if let Ok(mut map) = self.pending.lock() {
            map.remove(edit_id);
        }
    }
}

async fn wait_for_approval(
    mut rx: oneshot::Receiver<EditDecision>,
    cancel_flag: &Arc<AtomicBool>,
) -> Option<EditDecision> {
    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            return None;
        }
        tokio::select! {
            res = &mut rx => {
                if cancel_flag.load(Ordering::Relaxed) {
                    return None;
                }
                return res.ok();
            }
            _ = tokio::time::sleep(Duration::from_millis(200)) => {
                if cancel_flag.load(Ordering::Relaxed) {
                    return None;
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStepEvent {
    pub request_id: String,
    pub step_id: String,
    pub tool: String,
    pub label: String,
    pub status: String,
    pub detail: Option<String>,
    pub input_brief: Option<String>,
    pub output_brief: Option<String>,
}

fn build_step_input_brief(tool: &str, args: &Value) -> Option<String> {
    match tool {
        "list_files" => {
            let sub = args.get("subdir").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            if sub.is_empty() || sub == "." {
                Some(r#"list_files(".")"#.to_string())
            } else {
                Some(format!("list_files(\"{sub}\")"))
            }
        }
        "search_code" => {
            let q = args.get("query").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            let sub = args.get("subdir").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            if sub.is_empty() || sub == "." {
                Some(format!("search_code(\"{q}\")"))
            } else {
                Some(format!("search_code(\"{q}\", \"{sub}\")"))
            }
        }
        "read_file" => {
            let p = args.get("path").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            let start = args.get("start_line").and_then(|v| v.as_u64());
            let end = args.get("end_line").and_then(|v| v.as_u64());
            match (start, end) {
                (Some(s), Some(e)) => Some(format!("read_file(\"{p}\", {s}-{e})")),
                (Some(s), None) => Some(format!("read_file(\"{p}\", from line {s})")),
                _ => Some(format!("read_file(\"{p}\")")),
            }
        }
        "repo_map" => {
            let sub = args.get("subdir").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            if sub.is_empty() || sub == "." {
                Some(r#"repo_map(".")"#.to_string())
            } else {
                Some(format!("repo_map(\"{sub}\")"))
            }
        }
        "find_files" => {
            let pat = args.get("pattern").and_then(|v| v.as_str()).map(str::trim).unwrap_or("*");
            Some(format!("find_files(\"{pat}\")"))
        }
        "hashline_edit" => {
            let p = args.get("path").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            let n = args.get("edits").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
            Some(format!("hashline_edit(\"{p}\", {n} ops)"))
        }
        "patch_file" => {
            let p = args.get("path").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            Some(format!("patch_file(\"{p}\")"))
        }
        "propose_edit" => {
            let p = args.get("path").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            Some(format!("propose_edit(\"{p}\")"))
        }
        "run_command" => {
            let c = args.get("command").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            let short: String = c.chars().take(80).collect();
            Some(format!("run_command(\"{short}\")"))
        }
        other => Some(format!("{other}(...)")),
    }
}

fn build_step_output_brief(tool: &str, result: &Result<String, String>) -> Option<String> {
    match result {
        Err(err) => {
            let short: String = err.chars().take(160).collect();
            Some(short)
        }
        Ok(out) => match tool {
            "list_files" => {
                if out.starts_with("(workspace") {
                    return Some("Empty workspace folder".to_string());
                }
                let lines: Vec<&str> = out.lines().filter(|l| !l.trim().is_empty()).collect();
                let count = lines.len();
                let preview: Vec<&str> = lines.iter().take(4).copied().collect();
                if count <= 4 {
                    Some(format!("{count} items: {}", preview.join(", ")))
                } else {
                    Some(format!("{count} items: {}, ... (+{} more)", preview.join(", "), count - 4))
                }
            }
            "search_code" => {
                if out.starts_with("No matches") {
                    return Some(out.clone());
                }
                let lines: Vec<&str> = out.lines().filter(|l| !l.trim().is_empty()).collect();
                let count = lines.len();
                let first = lines.first().copied().unwrap_or("");
                let first_short: String = first.chars().take(90).collect();
                if count == 1 {
                    Some(format!("1 match: {first_short}"))
                } else {
                    Some(format!("{count} matches (first: {first_short})"))
                }
            }
            "read_file" => {
                // First line of tool_read_file is: "File: rel (lines X-Y of Z)"
                let header = out.lines().next().unwrap_or("Read file").trim();
                Some(header.to_string())
            }
            "propose_edit" => None,
            _ => {
                let first: String = out.lines().next().unwrap_or("").chars().take(120).collect();
                if first.is_empty() { None } else { Some(first) }
            }
        },
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEditEvent {
    pub request_id: String,
    pub id: String,
    pub path: String,
    pub is_new_file: bool,
    pub summary: String,
    pub diff: String,
    pub new_content: String,
    pub auto_applied: bool,
    pub action_kind: String,
}

#[derive(Debug, Clone)]
struct ParsedToolCall {
    id: String,
    name: String,
    arguments: Value,
}

#[derive(Debug, Clone)]
struct ToolTurnResponse {
    content: String,
    tool_calls: Vec<ParsedToolCall>,
    /// Preserves the exact provider assistant message JSON verbatim (including Gemini's
    /// `extra_content.google.thought_signature` on `tool_calls` parts).
    raw_assistant_message: Value,
    usage: Option<LlmUsage>,
}

fn extract_openai_usage_from_value(parsed: &Value) -> Option<LlmUsage> {
    let u = parsed.get("usage")?;
    let prompt = u.get("prompt_tokens").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
    let completion = u.get("completion_tokens").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok()).unwrap_or(0);
    let total = u.get("total_tokens").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok()).unwrap_or_else(|| prompt.saturating_add(completion));
    if prompt == 0 && completion == 0 && total == 0 {
        return None;
    }
    let cached = u
        .get("prompt_tokens_details")
        .and_then(|d| d.get("cached_tokens"))
        .and_then(|v| v.as_u64())
        .or_else(|| u.get("cache_read_input_tokens").and_then(|v| v.as_u64()))
        .or_else(|| u.get("cached_tokens").and_then(|v| v.as_u64()))
        .and_then(|n| u32::try_from(n).ok());
    Some(LlmUsage {
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
        cached_tokens: cached,
    })
}

fn extract_ollama_usage_from_value(parsed: &Value) -> Option<LlmUsage> {
    let prompt = parsed.get("prompt_eval_count").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok());
    let completion = parsed.get("eval_count").and_then(|v| v.as_u64()).and_then(|n| u32::try_from(n).ok());
    match (prompt, completion) {
        (Some(p), Some(c)) => Some(LlmUsage { prompt_tokens: p, completion_tokens: c, total_tokens: p.saturating_add(c), cached_tokens: None }),
        (Some(p), None) => Some(LlmUsage { prompt_tokens: p, completion_tokens: 0, total_tokens: p, cached_tokens: None }),
        (None, Some(c)) => Some(LlmUsage { prompt_tokens: 0, completion_tokens: c, total_tokens: c, cached_tokens: None }),
        (None, None) => None,
    }
}

/// Loads optional project-level agent instructions (`BUZ.md`, `AGENTS.md`, or `CLAUDE.md`)
/// strictly from the workspace root (capped to 4,000 chars).
fn load_project_instructions(root: &Path) -> Option<(String, String)> {
    for name in ["BUZ.md", "AGENTS.md", "CLAUDE.md"] {
        let candidate = root.join(name);
        if candidate.is_file() {
            if let Ok((safe, rel)) = resolve_inside_workspace(root, &candidate, false) {
                if let Ok(text) = read_text_file(&safe) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        let clipped: String = trimmed.chars().take(4000).collect();
                        return Some((rel, clipped));
                    }
                }
            }
        }
    }
    None
}

/// Builds the system prompt for Buz IDE's workspace-jailed Coder Mode v2.
pub fn build_coder_system_prompt(
    chat_language: &str,
    context: Option<&ChatContextPayload>,
    root: &Path,
    permission: AgentPermission,
) -> String {
    let lang_rule = match chat_language.trim().to_lowercase().as_str() {
        "ar" | "arabic" => "Respond in clear, concise modern Arabic (keeping code identifiers and file paths in English).",
        "en" | "english" => "Respond in clear, concise English.",
        _ => "Match the user's language automatically (clear modern Arabic when they write in Arabic; concise English when they write in English; keep code identifiers and file paths in English).",
    };

    let perm_rule = match permission {
        AgentPermission::ReadOnly => {
            "PERMISSION MODE: READ-ONLY (WORKSPACE ONLY). You can ONLY inspect, map, search, and read files inside the workspace. You CANNOT modify files or run commands. Provide clear analysis, diagnoses, or concrete code suggestions in chat."
        }
        AgentPermission::ReadWrite => {
            "PERMISSION MODE: READ & WRITE (APPROVAL REQUIRED, WORKSPACE ONLY). Use `patch_file` (preferred for existing files — surgical search/replace) or `propose_edit` (for new files or complete rewrites), and `run_command` to run builds/tests inside the workspace. Execution pauses on every write or command until the user clicks Approve or Reject."
        }
        AgentPermission::FullAccess => {
            "PERMISSION MODE: FULL ACCESS (AUTO-APPLY, STRICTLY INSIDE WORKSPACE ONLY). Edits via `patch_file`/`propose_edit` and workspace commands via `run_command` execute automatically without pausing for confirmation. Stay strictly inside the open workspace, keep edits minimal and safe, and verify with tests/build commands when helpful."
        }
    };

    let mut prompt = format!(
        "You are Buz Coder, a fast, precise software engineering agent inside Buz IDE designed for both small and large multi-file codebases.\n\
         \n\
         WORKSPACE SECURITY & WORKFLOW RULES (STRICT):\n\
         1. You are strictly confined to the user's currently open workspace folder. Never attempt to access paths outside the workspace or protected files (.git, .env, private keys).\n\
         2. {perm_rule}\n\
         3. Large-codebase workflow: start with `repo_map` or `find_files` / `search_code` to locate relevant symbols and files before calling `read_file` on specific line ranges. Never guess file contents or APIs.\n\
         4. Prefer `patch_file` (exact search/replace) over `propose_edit` when editing existing files so edits are fast, atomic, and preserve surrounding code. Use `propose_edit` for brand-new files.\n\
         5. Keep changes focused, minimal, and syntactically valid. After edits finish, give a concise final summary of what was inspected, changed, or verified.\n\
         6. CONVERSATION VS ACTION: If the user simply greets you or asks a general question (e.g., who you are, what you can do, or a conceptual question) without asking to inspect or edit files, reply directly and concisely in chat without calling tools or proposing unrequested edits.\n\
         7. {lang_rule}"
    );

    if let Some((file_name, guide)) = load_project_instructions(root) {
        prompt.push_str(&format!(
            "\n\nPROJECT INSTRUCTIONS ({file_name}):\n{guide}"
        ));
    }

    if let Some(ctx) = context {
        if !ctx.file_name.trim().is_empty() {
            prompt.push_str("\n\nACTIVE EDITOR CONTEXT:");
            prompt.push_str(&format!("\n- Active file: {}", ctx.file_name));
            if !ctx.language.is_empty() {
                prompt.push_str(&format!("\n- Language: {}", ctx.language));
            }
            if let (Some(line), Some(col)) = (ctx.line, ctx.col) {
                prompt.push_str(&format!("\n- Cursor: Line {line}, Column {col}"));
            }
            if let Some(selected) = &ctx.selected_text {
                if !selected.trim().is_empty() {
                    prompt.push_str(&format!(
                        "\n- Selected snippet:\n```\n{}\n```",
                        selected.trim()
                    ));
                }
            }
        }
        if let Some(term) = &ctx.terminal_output {
            if !term.trim().is_empty() {
                prompt.push_str(&format!(
                    "\n\nRECENT TERMINAL OUTPUT:\n```\n{}\n```",
                    term.trim()
                ));
            }
        }
        if let Some(repo_map) = &ctx.repo_map_context {
            if !repo_map.trim().is_empty() {
                prompt.push_str(&format!(
                    "\n\nSMART REPO MAP (PAGERANK + BM25 RANKED CONTEXT):\n```\n{}\n```",
                    repo_map.trim()
                ));
            }
        }
    }

    prompt
}

/// Returns the strictly workspace-jailed tool schemas for Coder Mode v2 filtered by permission.
pub fn coder_tool_definitions(permission: AgentPermission, mcp_tools: &[McpToolInfo]) -> Value {
    let mut tools = vec![
        json!({
            "type": "function",
            "function": {
                "name": "repo_map",
                "description": "Build a PageRank + BM25 ranked symbol map (files + top-level functions, classes, structs, interfaces, exports with line numbers) fitted to a token budget. Ideal first step in large projects.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "Optional identifier, feature, or topic query to rank matching files and symbols first."
                        },
                        "subdir": {
                            "type": "string",
                            "description": "Optional project-relative subdirectory to map (omit for full workspace)."
                        },
                        "token_budget": {
                            "type": "integer",
                            "description": "Optional approximate token budget (default 1500, max 4000)."
                        }
                    }
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "find_files",
                "description": "Find files inside the open workspace matching a wildcard pattern (e.g. '*.ts', '*store*', 'src/*.rs').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "pattern": {
                            "type": "string",
                            "description": "Wildcard pattern (* and ?) matched case-insensitively against file name or relative path."
                        },
                        "subdir": {
                            "type": "string",
                            "description": "Optional project-relative subdirectory."
                        }
                    },
                    "required": ["pattern"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "list_files",
                "description": "List files and folders inside the currently open project workspace (respects .gitignore and hides protected files).",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "subdir": {
                            "type": "string",
                            "description": "Optional project-relative subdirectory to list (omit or empty string for workspace root)."
                        }
                    }
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "search_code",
                "description": "Search for a text substring (case-insensitive) across project text files inside the open workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "Text string to search for."
                        },
                        "subdir": {
                            "type": "string",
                            "description": "Optional project-relative subdirectory to restrict the search."
                        },
                        "file_pattern": {
                            "type": "string",
                            "description": "Optional filename wildcard filter (e.g. '*.ts', '*.rs', '*.py')."
                        }
                    },
                    "required": ["query"]
                }
            }
        }),
        json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a UTF-8 text file inside the open project workspace with hash-anchored line tags ('line:hash | content') for use with hashline_edit.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Project-relative file path (e.g. 'src/Main.java')."
                        },
                        "start_line": {
                            "type": "integer",
                            "description": "Optional 1-indexed start line."
                        },
                        "end_line": {
                            "type": "integer",
                            "description": "Optional 1-indexed end line (max 400 lines per call)."
                        }
                    },
                    "required": ["path"]
                }
            }
        }),
    ];

    if permission != AgentPermission::ReadOnly {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "hashline_edit",
                "description": "Preferred surgical file editor using hash-anchored line references ('line:hash' from read_file). Atomically verifies every anchor hash before editing so stale or drifted lines are never corrupted.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Project-relative file path."
                        },
                        "summary": {
                            "type": "string",
                            "description": "Short 1-sentence summary of what these edits change."
                        },
                        "edits": {
                            "type": "array",
                            "description": "One or more non-overlapping hash-anchored line edits.",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "op": {
                                        "type": "string",
                                        "enum": ["replace", "insert_after", "insert_before", "delete"]
                                    },
                                    "start_anchor": {
                                        "type": "string",
                                        "description": "Anchor from read_file in '<line>:<2-hex-hash>' format, e.g. '12:a4'."
                                    },
                                    "end_anchor": {
                                        "type": "string",
                                        "description": "Optional inclusive end anchor for multi-line replace/delete."
                                    },
                                    "content": {
                                        "type": "string",
                                        "description": "Replacement or inserted text (required for replace, insert_after, insert_before)."
                                    }
                                },
                                "required": ["op", "start_anchor"]
                            }
                        }
                    },
                    "required": ["path", "summary", "edits"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "patch_file",
                "description": "Apply a surgical search-and-replace edit to an existing file inside the open workspace. Preferred over propose_edit for modifying existing files.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Project-relative file path."
                        },
                        "search": {
                            "type": "string",
                            "description": "Exact existing code snippet to replace (must match uniquely in the file)."
                        },
                        "replace": {
                            "type": "string",
                            "description": "Replacement code snippet."
                        },
                        "summary": {
                            "type": "string",
                            "description": "Short 1-sentence summary of what this patch changes."
                        }
                    },
                    "required": ["path", "search", "replace", "summary"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "propose_edit",
                "description": "Create a new file or completely rewrite a small file inside the open workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": {
                            "type": "string",
                            "description": "Project-relative file path."
                        },
                        "new_content": {
                            "type": "string",
                            "description": "The complete desired file content."
                        },
                        "summary": {
                            "type": "string",
                            "description": "Short 1-sentence summary of what this edit changes."
                        }
                    },
                    "required": ["path", "new_content", "summary"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Run a build, test, or linter command strictly inside the open workspace root (e.g. 'npm test', 'npx tsc --noEmit', 'cargo test', 'pytest').",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "command": {
                            "type": "string",
                            "description": "Shell command to run inside the workspace root."
                        },
                        "summary": {
                            "type": "string",
                            "description": "Short 1-sentence reason for running this command."
                        }
                    },
                    "required": ["command", "summary"]
                }
            }
        }));
    }

    if permission != AgentPermission::ReadOnly {
        for mcp_tool in mcp_tools {
            let wire_name = mcp_tool_wire_name(&mcp_tool.server_id, &mcp_tool.name);
            let desc = if mcp_tool.description.trim().is_empty() {
                format!("[MCP: {}] Execute tool '{}'", mcp_tool.server_id, mcp_tool.name)
            } else {
                format!("[MCP: {}] {}", mcp_tool.server_id, mcp_tool.description.trim())
            };
            tools.push(json!({
                "type": "function",
                "function": {
                    "name": wire_name,
                    "description": desc,
                    "parameters": mcp_tool.input_schema,
                }
            }));
        }
    }

    Value::Array(tools)
}

fn flatten_tree(nodes: &[FileNode], root: &Path, out: &mut Vec<String>) {
    for node in nodes {
        if out.len() >= MAX_LIST_ENTRIES {
            return;
        }
        let path = Path::new(&node.path);
        if let Ok(rel) = path.strip_prefix(root) {
            if is_protected_workspace_path(rel) {
                continue;
            }
            let rel_str = rel
                .to_string_lossy()
                .replace('\\', "/");
            if node.is_dir {
                out.push(format!("{rel_str}/"));
                if let Some(children) = &node.children {
                    flatten_tree(children, root, out);
                }
            } else {
                out.push(rel_str);
            }
        }
    }
}

fn tool_list_files(root: &Path, cfg: &AppConfig, args: &Value) -> Result<String, String> {
    let subdir = args
        .get("subdir")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    let target_dir = if subdir.is_empty() || subdir == "." {
        root.to_path_buf()
    } else {
        let (resolved, _) = resolve_inside_workspace(root, Path::new(subdir), false)
            .map_err(|e| e.to_string())?;
        resolved
    };

    let tree = list_workspace_tree(
        &target_dir,
        cfg.workspace.respect_gitignore,
        &cfg.workspace.ignore_patterns,
    )
    .map_err(|e| e.to_string())?;

    let canonical_root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut entries = Vec::new();
    flatten_tree(&tree, &canonical_root, &mut entries);
    if entries.is_empty() {
        // Fallback if paths weren't canonicalized identically on Windows
        flatten_tree(&tree, root, &mut entries);
    }

    if entries.is_empty() {
        Ok("(workspace directory is empty)".into())
    } else {
        Ok(entries.join("\n"))
    }
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.to_ascii_lowercase().chars().collect();
    let t: Vec<char> = text.to_ascii_lowercase().chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_idx, mut match_idx) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_idx = Some(pi);
            match_idx = ti;
            pi += 1;
        } else if let Some(si) = star_idx {
            pi = si + 1;
            match_idx += 1;
            ti = match_idx;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn is_heavy_ignored_dir(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "node_modules"
            | "target"
            | "dist"
            | "build"
            | ".git"
            | ".next"
            | ".venv"
            | "venv"
            | "__pycache__"
            | "vendor"
    )
}

fn tool_repo_map(root: &Path, cfg: &AppConfig, args: &Value) -> Result<String, String> {
    let subdir = args
        .get("subdir")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != ".");
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let budget = args
        .get("token_budget")
        .and_then(|v| v.as_u64())
        .map(|b| (b as usize).clamp(400, 4_000))
        .unwrap_or(1_500);

    let temp_state = crate::repo_index::RepoIndexState::default();
    let res = crate::repo_index::query_smart_context(
        &temp_state,
        root,
        cfg,
        query,
        None,
        &[],
        subdir,
        budget,
    )?;
    Ok(res.repo_map_text)
}

fn tool_find_files(root: &Path, cfg: &AppConfig, args: &Value) -> Result<String, String> {
    let pattern = args
        .get("pattern")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if pattern.is_empty() {
        return Err("find_files requires a non-empty 'pattern'".into());
    }
    let subdir = args
        .get("subdir")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let scan_root = if subdir.is_empty() || subdir == "." {
        root.to_path_buf()
    } else {
        let (resolved, _) = resolve_inside_workspace(root, Path::new(subdir), false)
            .map_err(|e| e.to_string())?;
        resolved
    };

    let patterns = cfg.workspace.ignore_patterns.clone();
    let mut builder = WalkBuilder::new(&scan_root);
    builder
        .hidden(false)
        .git_ignore(cfg.workspace.respect_gitignore)
        .git_global(false)
        .git_exclude(false)
        .require_git(false)
        .filter_entry(move |entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            if is_heavy_ignored_dir(&name) {
                return false;
            }
            !patterns.iter().any(|p| p == name.as_ref())
        });

    let mut matches = Vec::new();
    for entry in builder.build().flatten() {
        if matches.len() >= MAX_FIND_ENTRIES {
            break;
        }
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let Ok((_, rel)) = resolve_inside_workspace(root, entry.path(), false) else {
            continue;
        };
        let fname = entry.file_name().to_string_lossy();
        if wildcard_match(pattern, &rel) || wildcard_match(pattern, &fname) {
            matches.push(rel);
        }
    }
    if matches.is_empty() {
        Ok(format!("No files matched '{pattern}'."))
    } else {
        Ok(matches.join("\n"))
    }
}

fn tool_search_code(root: &Path, cfg: &AppConfig, args: &Value) -> Result<String, String> {
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if query.is_empty() {
        return Err("search_code requires a non-empty 'query'".into());
    }
    let query_lower = query.to_ascii_lowercase();

    let subdir = args
        .get("subdir")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let file_pattern = args
        .get("file_pattern")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    let search_root = if subdir.is_empty() || subdir == "." {
        root.to_path_buf()
    } else {
        let (resolved, _) = resolve_inside_workspace(root, Path::new(subdir), false)
            .map_err(|e| e.to_string())?;
        resolved
    };

    let patterns = cfg.workspace.ignore_patterns.clone();
    let mut builder = WalkBuilder::new(&search_root);
    builder
        .hidden(false)
        .git_ignore(cfg.workspace.respect_gitignore)
        .git_global(false)
        .git_exclude(false)
        .require_git(false)
        .filter_entry(move |entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            if is_heavy_ignored_dir(&name) {
                return false;
            }
            !patterns.iter().any(|p| p == name.as_ref())
        });

    let mut hits = Vec::new();
    for entry in builder.build().flatten() {
        if hits.len() >= MAX_SEARCH_HITS {
            break;
        }
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        let Ok((safe_path, rel)) = resolve_inside_workspace(root, path, false) else {
            continue;
        };
        if !file_pattern.is_empty() {
            let fname = entry.file_name().to_string_lossy();
            if !wildcard_match(file_pattern, &rel) && !wildcard_match(file_pattern, &fname) {
                continue;
            }
        }
        if let Ok(meta) = std::fs::metadata(&safe_path) {
            if meta.len() > MAX_SEARCH_FILE_BYTES {
                continue;
            }
        }
        let Ok(content) = read_text_file(&safe_path) else {
            continue;
        };
        for (idx, line) in content.lines().enumerate() {
            if line.to_ascii_lowercase().contains(&query_lower) {
                let snippet: String = line.trim().chars().take(180).collect();
                hits.push(format!("{}:{}: {}", rel, idx + 1, snippet));
                if hits.len() >= MAX_SEARCH_HITS {
                    break;
                }
            }
        }
    }

    if hits.is_empty() {
        Ok(format!("No matches found for '{query}'."))
    } else {
        Ok(hits.join("\n"))
    }
}

fn tool_read_file(root: &Path, args: &Value) -> Result<String, String> {
    let path_str = args
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if path_str.is_empty() {
        return Err("read_file requires a non-empty 'path'".into());
    }

    let (safe_path, rel) =
        resolve_inside_workspace(root, Path::new(path_str), false).map_err(|e| e.to_string())?;
    let content = read_text_file(&safe_path).map_err(|e| e.to_string())?;
    let lines: Vec<&str> = content.lines().collect();
    let total = lines.len();
    if total == 0 {
        return Ok(format!("File: {rel} (empty file)\n"));
    }

    let start = args
        .get("start_line")
        .and_then(|v| v.as_u64())
        .map(|n| (n as usize).saturating_sub(1))
        .unwrap_or(0)
        .min(total);
    let requested_end = args
        .get("end_line")
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .unwrap_or(start.saturating_add(MAX_READ_LINES));
    let end = requested_end
        .max(start)
        .min(start.saturating_add(MAX_READ_LINES))
        .min(total);

    let mut out = format!("File: {rel} (lines {}-{} of {total}, hash-anchored)\n", start + 1, end);
    out.push_str(&format_hashlined_slice(&lines, start, end));
    if end < total {
        out.push_str(&format!(
            "... ({} more lines; call read_file with start_line={} to continue)\n",
            total - end,
            end + 1
        ));
    }
    Ok(out)
}

struct PreparedEdit {
    edit_id: String,
    safe_path: PathBuf,
    rel_path: String,
    is_new_file: bool,
    summary: String,
    unified_diff: String,
    new_content: String,
    added_lines: usize,
    removed_lines: usize,
}

fn prepare_propose_edit(
    request_id: &str,
    edit_index: usize,
    root: &Path,
    args: &Value,
) -> Result<PreparedEdit, String> {
    let path_str = args
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let new_content = args
        .get("new_content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "propose_edit requires 'new_content'".to_string())?;
    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Update file")
        .to_string();

    if path_str.is_empty() {
        return Err("propose_edit requires a non-empty 'path'".into());
    }

    let (safe_path, rel) =
        resolve_inside_workspace(root, Path::new(path_str), false).map_err(|e| e.to_string())?;

    let is_new_file = !safe_path.exists();
    let old_content = if is_new_file {
        String::new()
    } else {
        read_text_file(&safe_path).map_err(|e| e.to_string())?
    };

    let diff_summary = compute_unified_diff(&rel, &old_content, new_content);
    let edit_id = format!("{request_id}-edit-{edit_index}");

    Ok(PreparedEdit {
        edit_id,
        safe_path,
        rel_path: rel,
        is_new_file,
        summary,
        unified_diff: diff_summary.unified_diff,
        new_content: new_content.to_string(),
        added_lines: diff_summary.added_lines,
        removed_lines: diff_summary.removed_lines,
    })
}

fn prepare_hashline_edit(
    request_id: &str,
    edit_index: usize,
    root: &Path,
    args: &Value,
) -> Result<PreparedEdit, String> {
    let path_str = args
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Hashline edit")
        .to_string();
    if path_str.is_empty() {
        return Err("hashline_edit requires a non-empty 'path'".into());
    }
    let raw_edits = args
        .get("edits")
        .ok_or_else(|| "hashline_edit requires an 'edits' array".to_string())?;
    let ops: Vec<HashlineEditOp> = serde_json::from_value(raw_edits.clone())
        .map_err(|e| format!("Invalid hashline_edit 'edits' payload: {e}"))?;

    let (safe_path, rel) =
        resolve_inside_workspace(root, Path::new(path_str), false).map_err(|e| e.to_string())?;
    if !safe_path.exists() {
        return Err(format!(
            "File '{rel}' does not exist. Use propose_edit to create new files."
        ));
    }

    let old_content = read_text_file(&safe_path).map_err(|e| e.to_string())?;
    let new_content = apply_hashline_edits(&old_content, &ops)?;
    let diff_summary = compute_unified_diff(&rel, &old_content, &new_content);
    let edit_id = format!("{request_id}-edit-{edit_index}");

    Ok(PreparedEdit {
        edit_id,
        safe_path,
        rel_path: rel,
        is_new_file: false,
        summary,
        unified_diff: diff_summary.unified_diff,
        new_content,
        added_lines: diff_summary.added_lines,
        removed_lines: diff_summary.removed_lines,
    })
}

fn prepare_patch_file(
    request_id: &str,
    edit_index: usize,
    root: &Path,
    args: &Value,
) -> Result<PreparedEdit, String> {
    let path_str = args
        .get("path")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    let search = args
        .get("search")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "patch_file requires 'search'".to_string())?;
    let replace = args
        .get("replace")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "patch_file requires 'replace'".to_string())?;
    let summary = args
        .get("summary")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Patch file")
        .to_string();

    if path_str.is_empty() || search.is_empty() {
        return Err("patch_file requires non-empty 'path' and 'search'".into());
    }

    let (safe_path, rel) =
        resolve_inside_workspace(root, Path::new(path_str), false).map_err(|e| e.to_string())?;
    if !safe_path.exists() {
        return Err(format!("File '{rel}' does not exist. Use propose_edit to create new files."));
    }

    let old_content = read_text_file(&safe_path).map_err(|e| e.to_string())?;
    let uses_crlf = old_content.contains("\r\n");
    let norm_old = old_content.replace("\r\n", "\n");
    let norm_search = search.replace("\r\n", "\n");
    let norm_replace = replace.replace("\r\n", "\n");

    let match_positions: Vec<usize> = norm_old
        .match_indices(&norm_search)
        .map(|(idx, _)| idx)
        .collect();
    if match_positions.is_empty() {
        return Err(format!(
            "Search snippet was not found in '{rel}'. Call read_file to inspect exact lines before patching."
        ));
    }
    if match_positions.len() > 1 {
        let line_nums: Vec<String> = match_positions
            .iter()
            .take(5)
            .map(|&idx| format!("L{}", norm_old[..idx].bytes().filter(|&b| b == b'\n').count() + 1))
            .collect();
        return Err(format!(
            "Search snippet matched {} locations in '{rel}' ({}). Include 1-2 surrounding lines to make it unique.",
            match_positions.len(),
            line_nums.join(", ")
        ));
    }

    let patched_lf = norm_old.replacen(&norm_search, &norm_replace, 1);
    let new_content = if uses_crlf {
        patched_lf.replace('\n', "\r\n")
    } else {
        patched_lf
    };

    let diff_summary = compute_unified_diff(&rel, &old_content, &new_content);
    let edit_id = format!("{request_id}-edit-{edit_index}");

    Ok(PreparedEdit {
        edit_id,
        safe_path,
        rel_path: rel,
        is_new_file: false,
        summary,
        unified_diff: diff_summary.unified_diff,
        new_content,
        added_lines: diff_summary.added_lines,
        removed_lines: diff_summary.removed_lines,
    })
}

fn has_parent_dir_traversal(lower: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i + 1 < bytes.len() {
        if bytes[i] == b'.' && bytes[i + 1] == b'.' {
            let before_ok = i == 0
                || matches!(
                    bytes[i - 1],
                    b' ' | b'\t' | b'/' | b'\\' | b'"' | b'\'' | b'=' | b':' | b';' | b'&' | b'|' | b'('
                )
                || (i >= 2 && &bytes[i - 2..i] == b"cd");
            let after_ok = i + 2 == bytes.len()
                || matches!(
                    bytes[i + 2],
                    b' ' | b'\t' | b'/' | b'\\' | b'"' | b'\'' | b';' | b'&' | b'|' | b')'
                );
            if before_ok && after_ok {
                return true;
            }
        }
        i += 1;
    }
    false
}

fn has_windows_drive_path(lower: &str) -> bool {
    let bytes = lower.as_bytes();
    for i in 0..bytes.len().saturating_sub(2) {
        if bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && (bytes[i + 2] == b'\\' || bytes[i + 2] == b'/')
        {
            let before_is_ident = i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_');
            if !before_is_ident {
                return true;
            }
        }
    }
    false
}

/// Validates that a shell command stays strictly inside the workspace and blocks host/secret escapes.
pub fn validate_workspace_command(command: &str) -> Result<(), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("Command cannot be empty.".into());
    }
    let lower = trimmed.to_ascii_lowercase();

    if has_parent_dir_traversal(&lower) {
        return Err(
            "Command blocked by workspace sandbox security policy (parent directory '..' traversal is forbidden)."
                .into(),
        );
    }
    if has_windows_drive_path(&lower) || lower.contains("\\\\") {
        return Err(
            "Command blocked by workspace sandbox security policy (absolute drive or UNC paths are forbidden)."
                .into(),
        );
    }

    const BLOCKED_SUBSTRINGS: &[&str] = &[
        "cd /", "cd ~", "cd \\", "~/", "~\\",
        "rm -rf /", "rm -rf ~", "rm -fr /", "rm -fr ~",
        "del /s", "rmdir /s", "rd /s", "format ", "mkfs", "dd if=",
        "shutdown", "reboot", "reg delete", "reg add", "set-executionpolicy",
        "powershell", "pwsh", "cmd /c", "cmd.exe", "wsl", "mshta", "certutil", "bitsadmin",
        "invoke-expression", "invoke-webrequest", "iex ", "curl ", "wget ",
        "start /", "explorer ", "runas", "sudo ", "mklink", "ln -s",
        "%userprofile%", "%windir%", "%appdata%", "%localappdata%", "%systemroot%",
        "%homepath%", "%homedrive%", "%programfiles%", "$env:", "$home", "${home}",
        "/etc/", "/root/", "/home/", "/usr/", "/var/", "/tmp/", "/proc/", "/sys/", "/opt/", "/bin/", "/sbin/", "/dev/",
        ".git/", ".git\\", ".buz/", ".buz\\", ".env", "id_rsa", "id_ed25519", ".pem", ".key", ".pfx", ".p12",
    ];
    if lower.starts_with("start ") {
        return Err(
            "Command blocked by workspace sandbox security policy (launching external windows via 'start' is forbidden)."
                .into(),
        );
    }
    for pat in BLOCKED_SUBSTRINGS {
        if lower.contains(pat) {
            return Err(format!(
                "Command blocked by workspace sandbox security policy (contains forbidden pattern '{}'). Commands must stay strictly inside the open project.",
                pat
            ));
        }
    }
    Ok(())
}

async fn tool_run_command(root: &Path, command: &str) -> Result<String, String> {
    validate_workspace_command(command)?;

    #[cfg(windows)]
    let mut cmd = {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let mut c = tokio::process::Command::new("cmd");
        c.args(["/C", command]).creation_flags(CREATE_NO_WINDOW);
        c
    };

    #[cfg(not(windows))]
    let mut cmd = {
        let mut c = tokio::process::Command::new("sh");
        c.args(["-c", command]);
        c
    };

    cmd.current_dir(root)
        .kill_on_drop(true)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());

    let output = tokio::time::timeout(Duration::from_secs(30), cmd.output())
        .await
        .map_err(|_| "Command timed out after 30 seconds.".to_string())?
        .map_err(|e| format!("Failed to execute command: {e}"))?;

    let code = output.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut combined = format!("Exit code: {code}\n");
    if !stdout.trim().is_empty() {
        combined.push_str("STDOUT:\n");
        combined.push_str(&stdout);
        combined.push('\n');
    }
    if !stderr.trim().is_empty() {
        combined.push_str("STDERR:\n");
        combined.push_str(&stderr);
        combined.push('\n');
    }
    if combined.len() > MAX_COMMAND_OUTPUT_CHARS {
        let truncated: String = combined.chars().take(MAX_COMMAND_OUTPUT_CHARS).collect();
        Ok(format!("{truncated}\n... [command output truncated]"))
    } else {
        Ok(combined)
    }
}

/// Compacts older verbose tool outputs when the conversation grows large so 25-step refactors
/// stay well within context limits without losing recent tool state or user instructions.
fn compact_wire_messages(wire_messages: &mut [Value]) {
    let total_chars: usize = wire_messages
        .iter()
        .map(|m| m.get("content").and_then(|v| v.as_str()).map(|s| s.len()).unwrap_or(0))
        .sum();
    if total_chars < COMPACT_THRESHOLD_CHARS || wire_messages.len() <= 8 {
        return;
    }
    let protect_from = wire_messages.len().saturating_sub(6);
    for msg in wire_messages.iter_mut().take(protect_from).skip(1) {
        let is_tool = msg.get("role").and_then(|v| v.as_str()) == Some("tool");
        if !is_tool {
            continue;
        }
        if let Some(content) = msg.get("content").and_then(|v| v.as_str()) {
            if content.len() > 360 {
                let head: String = content.chars().take(240).collect();
                msg["content"] = Value::String(format!(
                    "{head}\n... [earlier tool output compacted to save context]"
                ));
            }
        }
    }
}

fn parse_tool_arguments(raw: &Value) -> Value {
    match raw {
        Value::Object(_) => raw.clone(),
        Value::String(s) => serde_json::from_str(s).unwrap_or_else(|_| json!({})),
        _ => json!({}),
    }
}

async fn call_openai_compat_with_tools(
    client: &Client,
    cfg: &LlmConfig,
    messages: &[Value],
    tools: &Value,
) -> Result<ToolTurnResponse, LlmError> {
    let endpoint = format!("{}/chat/completions", cfg.base_url.trim_end_matches('/'));
    let wire_model = normalize_model_for_wire(&cfg.provider, &cfg.base_url, &cfg.model);
    let is_anthropic = cfg.provider.trim().eq_ignore_ascii_case("anthropic")
        || cfg.base_url.to_ascii_lowercase().contains("api.anthropic.com");
    let mut body = json!({
        "model": wire_model,
        "messages": messages,
        "tools": tools,
        "tool_choice": "auto",
        "temperature": cfg.temperature,
        "stream": false
    });
    if is_anthropic {
        body["max_tokens"] = json!(4096);
    }

    let mut req = client.post(&endpoint).json(&body);
    let trimmed_key = cfg.api_key.trim();
    if !trimmed_key.is_empty() {
        req = req.bearer_auth(trimmed_key);
    }
    if cfg.provider.trim().eq_ignore_ascii_case("openrouter") {
        req = req
            .header("HTTP-Referer", "https://buz.omaraldhafeeri.workers.dev")
            .header("X-Title", "Buz IDE");
    }
    if is_anthropic {
        req = req.header("anthropic-version", "2023-06-01");
        if !trimmed_key.is_empty() {
            req = req.header("x-api-key", trimmed_key);
        }
    }

    let resp = req.send().await.map_err(|e| {
        LlmError::Network(format!(
            "Failed to connect to {} at {endpoint}: {e}",
            cfg.provider
        ))
    })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(LlmError::Provider(format!(
            "{} error (HTTP {status}): {}",
            cfg.provider,
            text.chars().take(300).collect::<String>()
        )));
    }

    let parsed: Value = resp
        .json()
        .await
        .map_err(|e| LlmError::Parse(e.to_string()))?;

    if let Some(err_msg) = parsed
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(|m| m.as_str())
    {
        return Err(LlmError::Provider(err_msg.to_string()));
    }

    let msg = parsed
        .get("choices")
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|c| c.get("message"))
        .ok_or_else(|| LlmError::Parse("Missing choices[0].message in response".into()))?;

    let content = msg
        .get("content")
        .and_then(|c| c.as_str())
        .unwrap_or_default()
        .to_string();

    let mut tool_calls = Vec::new();
    if let Some(calls) = msg.get("tool_calls").and_then(|v| v.as_array()) {
        for (idx, call) in calls.iter().enumerate() {
            let id = call
                .get("id")
                .and_then(|v| v.as_str())
                .map(String::from)
                .unwrap_or_else(|| format!("call_{idx}"));
            if let Some(func) = call.get("function") {
                if let Some(name) = func.get("name").and_then(|v| v.as_str()) {
                    let args_raw = func.get("arguments").unwrap_or(&Value::Null);
                    tool_calls.push(ParsedToolCall {
                        id,
                        name: name.to_string(),
                        arguments: parse_tool_arguments(args_raw),
                    });
                }
            }
        }
    }

    Ok(ToolTurnResponse {
        content,
        tool_calls,
        raw_assistant_message: msg.clone(),
        usage: extract_openai_usage_from_value(&parsed),
    })
}

async fn call_ollama_with_tools(
    client: &Client,
    cfg: &LlmConfig,
    messages: &[Value],
    tools: &Value,
) -> Result<ToolTurnResponse, LlmError> {
    let endpoint = format!("{}/api/chat", cfg.base_url.trim_end_matches('/'));
    let body = json!({
        "model": cfg.model,
        "messages": messages,
        "tools": tools,
        "stream": false,
        "options": {
            "temperature": cfg.temperature
        }
    });

    let resp = client.post(&endpoint).json(&body).send().await.map_err(|e| {
        LlmError::Network(format!(
            "Failed to connect to Ollama at {endpoint}. Make sure Ollama is running. ({e})"
        ))
    })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(LlmError::Provider(format!(
            "Ollama error (HTTP {status}): {text}"
        )));
    }

    let parsed: Value = resp
        .json()
        .await
        .map_err(|e| LlmError::Parse(e.to_string()))?;

    if let Some(err_msg) = parsed.get("error").and_then(|e| e.as_str()) {
        return Err(LlmError::Provider(err_msg.to_string()));
    }

    let msg = parsed
        .get("message")
        .ok_or_else(|| LlmError::Parse("Missing message in Ollama response".into()))?;

    let content = msg
        .get("content")
        .and_then(|c| c.as_str())
        .unwrap_or_default()
        .to_string();

    let mut tool_calls = Vec::new();
    if let Some(calls) = msg.get("tool_calls").and_then(|v| v.as_array()) {
        for (idx, call) in calls.iter().enumerate() {
            if let Some(func) = call.get("function") {
                if let Some(name) = func.get("name").and_then(|v| v.as_str()) {
                    let args_raw = func.get("arguments").unwrap_or(&Value::Null);
                    tool_calls.push(ParsedToolCall {
                        id: format!("ollama_call_{idx}"),
                        name: name.to_string(),
                        arguments: parse_tool_arguments(args_raw),
                    });
                }
            }
        }
    }

    Ok(ToolTurnResponse {
        content,
        tool_calls,
        raw_assistant_message: msg.clone(),
        usage: extract_ollama_usage_from_value(&parsed),
    })
}

/// Runs the workspace-jailed Coder Mode v2 agent loop.
/// Returns `(final_assistant_text, touched_relative_files)`.
#[allow(clippy::too_many_arguments)]
pub async fn run_coder_agent(
    app: &AppHandle,
    cfg: &AppConfig,
    workspace_root: Option<&Path>,
    request_id: &str,
    history: &[ChatMessage],
    context: Option<&ChatContextPayload>,
    cancel_flag: Arc<AtomicBool>,
    approvals: &AgentApprovalState,
    preview_state: &LivePreviewState,
    mcp_state: &McpClientState,
    permission: AgentPermission,
) -> Result<(String, Vec<String>, Option<LlmUsage>), String> {
    let Some(root) = workspace_root else {
        return Err(
            "Coder Mode requires an open project folder. Open a folder first so Buz Coder stays strictly inside your workspace."
                .into(),
        );
    };

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let system_prompt =
        build_coder_system_prompt(&cfg.editor.chat_language, context, root, permission);
    let mcp_tools = mcp_state.list_connected_tools();
    let tools = coder_tool_definitions(permission, &mcp_tools);
    let is_ollama = cfg.llm.provider.trim().eq_ignore_ascii_case("ollama");
    if !is_ollama && !is_openai_compat_provider(&cfg.llm.provider) {
        return Err(format!("Unsupported provider for Coder Mode: {}", cfg.llm.provider));
    }

    let mut wire_messages: Vec<Value> = Vec::with_capacity(history.len() + 1);
    wire_messages.push(json!({
        "role": "system",
        "content": system_prompt
    }));
    for m in history {
        wire_messages.push(json!({
            "role": m.role,
            "content": m.content
        }));
    }

    let mut touched_files: Vec<String> = Vec::new();
    let mut step_counter: usize = 0;
    let mut edit_counter: usize = 0;
    let mut last_turn_usage: Option<LlmUsage> = None;

    for iter in 0..MAX_AGENT_ITERATIONS {
        if cancel_flag.load(Ordering::Relaxed) {
            return Ok((String::new(), touched_files, last_turn_usage));
        }

        if iter >= 4 {
            compact_wire_messages(&mut wire_messages);
        }

        let turn = if is_ollama {
            call_ollama_with_tools(&client, &cfg.llm, &wire_messages, &tools).await
        } else {
            call_openai_compat_with_tools(&client, &cfg.llm, &wire_messages, &tools).await
        }
        .map_err(|e| e.to_string())?;

        if let Some(u) = turn.usage {
            last_turn_usage = Some(u);
        }

        if turn.tool_calls.is_empty() {
            return Ok((turn.content, touched_files, last_turn_usage));
        }

        wire_messages.push(turn.raw_assistant_message);

        for call in turn.tool_calls {
            if cancel_flag.load(Ordering::Relaxed) {
                return Ok((String::new(), touched_files, last_turn_usage));
            }
            step_counter += 1;
            let step_id = format!("{request_id}-step-{step_counter}");
            let label = match call.name.as_str() {
                "repo_map" => "Mapping project symbols".to_string(),
                "find_files" => {
                    let pat = call.arguments.get("pattern").and_then(|v| v.as_str()).unwrap_or("*");
                    format!("Finding files matching \"{pat}\"")
                }
                "list_files" => {
                    let sub = call.arguments.get("subdir").and_then(|v| v.as_str()).unwrap_or("");
                    if sub.is_empty() {
                        "Listing project files".to_string()
                    } else {
                        format!("Listing {sub}")
                    }
                }
                "search_code" => {
                    let q = call.arguments.get("query").and_then(|v| v.as_str()).unwrap_or("");
                    format!("Searching \"{q}\"")
                }
                "read_file" => {
                    let p = call.arguments.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    format!("Reading {p}")
                }
                "hashline_edit" => {
                    let p = call.arguments.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    format!("Hashline editing {p}")
                }
                "patch_file" => {
                    let p = call.arguments.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    format!("Patching {p}")
                }
                "propose_edit" => {
                    let p = call.arguments.get("path").and_then(|v| v.as_str()).unwrap_or("");
                    format!("Editing {p}")
                }
                "run_command" => {
                    let c = call.arguments.get("command").and_then(|v| v.as_str()).unwrap_or("");
                    let short: String = c.chars().take(60).collect();
                    format!("Running `{short}`")
                }
                other => {
                    if let Some((srv, tool)) = parse_mcp_tool_wire_name(other) {
                        format!("MCP [{srv}]: {tool}")
                    } else {
                        format!("Tool: {other}")
                    }
                }
            };

            let input_brief = build_step_input_brief(&call.name, &call.arguments);

            let _ = app.emit(
                "agent://step",
                AgentStepEvent {
                    request_id: request_id.to_string(),
                    step_id: step_id.clone(),
                    tool: call.name.clone(),
                    label: label.clone(),
                    status: "running".into(),
                    detail: None,
                    input_brief: input_brief.clone(),
                    output_brief: None,
                },
            );

            let mut final_label = label.clone();
            let exec_result: Result<String, String> = match call.name.as_str() {
                "repo_map" => tool_repo_map(root, cfg, &call.arguments),
                "find_files" => tool_find_files(root, cfg, &call.arguments),
                "list_files" => tool_list_files(root, cfg, &call.arguments),
                "search_code" => tool_search_code(root, cfg, &call.arguments),
                "read_file" => {
                    let res = tool_read_file(root, &call.arguments);
                    if res.is_ok() {
                        if let Some(p) = call.arguments.get("path").and_then(|v| v.as_str()) {
                            let clean = p.replace('\\', "/");
                            if !touched_files.contains(&clean) {
                                touched_files.push(clean);
                            }
                        }
                    }
                    res
                }
                "hashline_edit" | "patch_file" | "propose_edit" => {
                    if permission == AgentPermission::ReadOnly {
                        Err("Permission denied: Read-Only mode does not allow modifying files.".into())
                    } else {
                        edit_counter += 1;
                        let prep_res = if call.name == "hashline_edit" {
                            prepare_hashline_edit(request_id, edit_counter, root, &call.arguments)
                        } else if call.name == "patch_file" {
                            prepare_patch_file(request_id, edit_counter, root, &call.arguments)
                        } else {
                            prepare_propose_edit(request_id, edit_counter, root, &call.arguments)
                        };
                        match prep_res {
                            Ok(prep) => {
                                if permission == AgentPermission::FullAccess {
                                    // Auto-apply strictly inside workspace without waiting for user click
                                    match write_text_file(&prep.safe_path, &prep.new_content) {
                                        Ok(()) => {
                                            preview_state.notify_path(&prep.rel_path);
                                            let _ = app.emit("preview:changed", &prep.rel_path);
                                            let _ = app.emit(
                                                "agent://edit",
                                                AgentEditEvent {
                                                    request_id: request_id.to_string(),
                                                    id: prep.edit_id.clone(),
                                                    path: prep.rel_path.clone(),
                                                    is_new_file: prep.is_new_file,
                                                    summary: prep.summary.clone(),
                                                    diff: prep.unified_diff.clone(),
                                                    new_content: prep.new_content.clone(),
                                                    auto_applied: true,
                                                    action_kind: "edit".into(),
                                                },
                                            );
                                            if !touched_files.contains(&prep.rel_path) {
                                                touched_files.push(prep.rel_path.clone());
                                            }
                                            final_label = if prep.is_new_file {
                                                format!("Auto-created {}", prep.rel_path)
                                            } else {
                                                format!("Auto-applied edit to {}", prep.rel_path)
                                            };
                                            Ok(format!(
                                                "AUTO_APPLIED (Full Access): Applied edit to '{}' (+{} / -{} lines).",
                                                prep.rel_path, prep.added_lines, prep.removed_lines
                                            ))
                                        }
                                        Err(e) => Err(format!("Failed to write '{}': {e}", prep.rel_path)),
                                    }
                                } else {
                                    // Read & Write mode: pause and wait for explicit user approval
                                    let rx = approvals.register(request_id, &prep.edit_id);
                                    let _ = app.emit(
                                        "agent://step",
                                        AgentStepEvent {
                                            request_id: request_id.to_string(),
                                            step_id: step_id.clone(),
                                            tool: call.name.clone(),
                                            label: format!("Waiting for approval on {}", prep.rel_path),
                                            status: "waiting".into(),
                                            detail: None,
                                            input_brief: input_brief.clone(),
                                            output_brief: None,
                                        },
                                    );
                                    let _ = app.emit(
                                        "agent://edit",
                                        AgentEditEvent {
                                            request_id: request_id.to_string(),
                                            id: prep.edit_id.clone(),
                                            path: prep.rel_path.clone(),
                                            is_new_file: prep.is_new_file,
                                            summary: prep.summary.clone(),
                                            diff: prep.unified_diff.clone(),
                                            new_content: prep.new_content.clone(),
                                            auto_applied: false,
                                            action_kind: "edit".into(),
                                        },
                                    );

                                    let decision = wait_for_approval(rx, &cancel_flag).await;
                                    approvals.cleanup(&prep.edit_id);

                                    match decision {
                                        Some(EditDecision::Approve) => {
                                            if !touched_files.contains(&prep.rel_path) {
                                                touched_files.push(prep.rel_path.clone());
                                            }
                                            final_label = if prep.is_new_file {
                                                format!("Created {}", prep.rel_path)
                                            } else {
                                                format!("Applied edit to {}", prep.rel_path)
                                            };
                                            Ok(format!(
                                                "APPLIED: User approved and applied the edit to '{}' (+{} / -{} lines). The file on disk is now updated.",
                                                prep.rel_path, prep.added_lines, prep.removed_lines
                                            ))
                                        }
                                        Some(EditDecision::Reject) => {
                                            final_label = format!("Rejected edit to {}", prep.rel_path);
                                            Ok(format!(
                                                "REJECTED_BY_USER: The user rejected your proposed edit to '{}'. The file was NOT modified. Do not re-propose the same edit unless asked; acknowledge or adjust your approach.",
                                                prep.rel_path
                                            ))
                                        }
                                        None => {
                                            let _ = app.emit(
                                                "agent://step",
                                                AgentStepEvent {
                                                    request_id: request_id.to_string(),
                                                    step_id,
                                                    tool: call.name.clone(),
                                                    label: format!("Cancelled edit to {}", prep.rel_path),
                                                    status: "error".into(),
                                                    detail: Some("Cancelled by user".into()),
                                                    input_brief: input_brief.clone(),
                                                    output_brief: Some("Cancelled by user".into()),
                                                },
                                            );
                                            return Ok((String::new(), touched_files, last_turn_usage));
                                        }
                                    }
                                }
                            }
                            Err(e) => Err(e),
                        }
                    }
                }
                "run_command" => {
                    if permission == AgentPermission::ReadOnly {
                        Err("Permission denied: Read-Only mode does not allow running commands.".into())
                    } else {
                        let cmd_str = call
                            .arguments
                            .get("command")
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .unwrap_or("");
                        let summary = call
                            .arguments
                            .get("summary")
                            .and_then(|v| v.as_str())
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .unwrap_or("Run workspace command")
                            .to_string();
                        if let Err(e) = validate_workspace_command(cmd_str) {
                            Err(e)
                        } else if permission == AgentPermission::FullAccess {
                            edit_counter += 1;
                            let cmd_id = format!("{request_id}-cmd-{edit_counter}");
                            let _ = app.emit(
                                "agent://edit",
                                AgentEditEvent {
                                    request_id: request_id.to_string(),
                                    id: cmd_id,
                                    path: format!("$ {cmd_str}"),
                                    is_new_file: false,
                                    summary,
                                    diff: format!("+ $ {cmd_str}"),
                                    new_content: cmd_str.to_string(),
                                    auto_applied: true,
                                    action_kind: "command".into(),
                                },
                            );
                            final_label = format!("Auto-ran `{}`", cmd_str.chars().take(50).collect::<String>());
                            tool_run_command(root, cmd_str).await
                        } else {
                            edit_counter += 1;
                            let cmd_id = format!("{request_id}-cmd-{edit_counter}");
                            let rx = approvals.register(request_id, &cmd_id);
                            let _ = app.emit(
                                "agent://step",
                                AgentStepEvent {
                                    request_id: request_id.to_string(),
                                    step_id: step_id.clone(),
                                    tool: call.name.clone(),
                                    label: format!("Waiting to run `{}`", cmd_str.chars().take(45).collect::<String>()),
                                    status: "waiting".into(),
                                    detail: None,
                                    input_brief: input_brief.clone(),
                                    output_brief: None,
                                },
                            );
                            let _ = app.emit(
                                "agent://edit",
                                AgentEditEvent {
                                    request_id: request_id.to_string(),
                                    id: cmd_id.clone(),
                                    path: format!("$ {cmd_str}"),
                                    is_new_file: false,
                                    summary,
                                    diff: format!("+ $ {cmd_str}"),
                                    new_content: cmd_str.to_string(),
                                    auto_applied: false,
                                    action_kind: "command".into(),
                                },
                            );
                            let decision = wait_for_approval(rx, &cancel_flag).await;
                            approvals.cleanup(&cmd_id);
                            match decision {
                                Some(EditDecision::Approve) => {
                                    final_label = format!("Ran `{}`", cmd_str.chars().take(50).collect::<String>());
                                    tool_run_command(root, cmd_str).await
                                }
                                Some(EditDecision::Reject) => {
                                    final_label = "Rejected command".to_string();
                                    Ok("REJECTED_BY_USER: The user declined to run this command.".into())
                                }
                                None => {
                                    let _ = app.emit(
                                        "agent://step",
                                        AgentStepEvent {
                                            request_id: request_id.to_string(),
                                            step_id,
                                            tool: call.name.clone(),
                                            label: "Cancelled command".to_string(),
                                            status: "error".into(),
                                            detail: Some("Cancelled by user".into()),
                                            input_brief: input_brief.clone(),
                                            output_brief: Some("Cancelled by user".into()),
                                        },
                                    );
                                    return Ok((String::new(), touched_files, last_turn_usage));
                                }
                            }
                        }
                    }
                }
                unknown => {
                    if let Some((srv, tool_name)) = parse_mcp_tool_wire_name(unknown) {
                        if permission == AgentPermission::ReadOnly {
                            Err("MCP tools are disabled in Read-Only permission mode.".into())
                        } else {
                            let approved = if permission == AgentPermission::FullAccess {
                                true
                            } else {
                                edit_counter += 1;
                                let edit_id = format!("{request_id}-mcp-{edit_counter}");
                                let rx = approvals.register(request_id, &edit_id);
                                let pretty_args = serde_json::to_string_pretty(&call.arguments)
                                    .unwrap_or_else(|_| call.arguments.to_string());
                                let _ = app.emit(
                                    "agent://edit",
                                    AgentEditEvent {
                                        request_id: request_id.to_string(),
                                        id: edit_id.clone(),
                                        path: format!("mcp://{srv}/{tool_name}"),
                                        is_new_file: false,
                                        summary: format!("Run MCP tool '{tool_name}' on server '{srv}'"),
                                        diff: format!("@@ MCP Tool Call @@\n+ Server: {srv}\n+ Tool: {tool_name}\n+ Arguments:\n{pretty_args}"),
                                        new_content: pretty_args,
                                        auto_applied: false,
                                        action_kind: "command".into(),
                                    },
                                );
                                let _ = app.emit(
                                    "agent://step",
                                    AgentStepEvent {
                                        request_id: request_id.to_string(),
                                        step_id: step_id.clone(),
                                        tool: call.name.clone(),
                                        label: format!("Waiting for approval: {srv}/{tool_name}"),
                                        status: "waiting".into(),
                                        detail: Some(format!("{srv}/{tool_name}")),
                                        input_brief: input_brief.clone(),
                                        output_brief: None,
                                    },
                                );
                                let decision = wait_for_approval(rx, &cancel_flag).await;
                                approvals.cleanup(&edit_id);
                                match decision {
                                    Some(d) => matches!(d, EditDecision::Approve),
                                    None => {
                                        return Ok((String::new(), touched_files, last_turn_usage));
                                    }
                                }
                            };
                            if !approved {
                                Err(format!("User rejected MCP tool call '{srv}/{tool_name}'."))
                            } else {
                                let state_clone = mcp_state.clone();
                                let args_clone = call.arguments.clone();
                                match tokio::task::spawn_blocking(move || {
                                    state_clone.call_tool(&srv, &tool_name, args_clone)
                                })
                                .await
                                {
                                    Ok(Ok(res)) => {
                                        if res.ok {
                                            Ok(res.content)
                                        } else {
                                            Err(format!("MCP tool error: {}", res.content))
                                        }
                                    }
                                    Ok(Err(e)) => Err(e),
                                    Err(e) => Err(format!("MCP task join error: {e}")),
                                }
                            }
                        }
                    } else {
                        Err(format!(
                            "Unknown tool '{unknown}'. Available tools: repo_map, find_files, list_files, search_code, read_file, hashline_edit, patch_file, propose_edit, run_command."
                        ))
                    }
                }
            };

            let output_brief = build_step_output_brief(&call.name, &exec_result);
            let (status, tool_output, detail) = match exec_result {
                Ok(out) => ("done".to_string(), out, None),
                Err(err) => ("error".to_string(), format!("ERROR: {err}"), Some(err)),
            };

            let _ = app.emit(
                "agent://step",
                AgentStepEvent {
                    request_id: request_id.to_string(),
                    step_id,
                    tool: call.name.clone(),
                    label: final_label,
                    status,
                    detail,
                    input_brief,
                    output_brief,
                },
            );

            if is_ollama {
                wire_messages.push(json!({
                    "role": "tool",
                    "content": tool_output
                }));
            } else {
                wire_messages.push(json!({
                    "role": "tool",
                    "tool_call_id": call.id,
                    "content": tool_output
                }));
            }
        }
    }

    Ok((
        format!(
            "Reached maximum agent steps ({MAX_AGENT_ITERATIONS}) for this request. Review any applied or proposed edits above, or send a follow-up to continue."
        ),
        touched_files,
        last_turn_usage,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::AppConfig;
    use tempfile::tempdir;

    #[test]
    fn parses_agent_permission_modes() {
        assert_eq!(AgentPermission::from_opt(Some("read_only")), AgentPermission::ReadOnly);
        assert_eq!(AgentPermission::from_opt(Some("READ")), AgentPermission::ReadOnly);
        assert_eq!(AgentPermission::from_opt(Some("full_access")), AgentPermission::FullAccess);
        assert_eq!(AgentPermission::from_opt(Some("full")), AgentPermission::FullAccess);
        assert_eq!(AgentPermission::from_opt(Some("read_write")), AgentPermission::ReadWrite);
        assert_eq!(AgentPermission::from_opt(None), AgentPermission::ReadWrite);
    }

    #[tokio::test]
    async fn approval_state_resolves_cancels_and_cleans_up() {
        let state = AgentApprovalState::default();
        let rx1 = state.register("req-1", "edit-1");
        assert!(state.resolve("edit-1", EditDecision::Approve));
        assert_eq!(rx1.await.unwrap(), EditDecision::Approve);
        assert!(!state.resolve("edit-1", EditDecision::Reject));

        let rx2 = state.register("req-2", "edit-2");
        state.cancel_request("req-2");
        assert_eq!(rx2.await.unwrap(), EditDecision::Reject);

        let _rx3 = state.register("req-3", "edit-3");
        state.cleanup("edit-3");
        assert!(!state.resolve("edit-3", EditDecision::Approve));
    }

    #[test]
    fn validates_workspace_commands_strictly() {
        assert!(validate_workspace_command("npm test").is_ok());
        assert!(validate_workspace_command("cargo test --lib").is_ok());
        assert!(validate_workspace_command("python3 src/main.py").is_ok());

        assert!(validate_workspace_command("   ").is_err());
        assert!(validate_workspace_command("cat ../secret.txt").is_err());
        assert!(validate_workspace_command("cd ..").is_err());
        assert!(validate_workspace_command("type C:\\Windows\\win.ini").is_err());
        assert!(validate_workspace_command("cat /etc/passwd").is_err());
        assert!(validate_workspace_command("cat .env").is_err());
        assert!(validate_workspace_command("curl https://evil.example").is_err());
        assert!(validate_workspace_command("sudo rm -rf /").is_err());
        assert!(validate_workspace_command("powershell -c whoami").is_err());
    }

    #[test]
    fn matches_wildcards_ignores_heavy_dirs_and_parses_tool_args() {
        assert!(wildcard_match("*.ts", "src/app.ts"));
        assert!(wildcard_match("src/**/test_*.py", "src/a/b/test_ok.py"));
        assert!(!wildcard_match("*.rs", "src/app.ts"));

        assert!(is_heavy_ignored_dir("node_modules"));
        assert!(is_heavy_ignored_dir("target"));
        assert!(!is_heavy_ignored_dir("src"));

        assert_eq!(parse_tool_arguments(&json!({"a": 1})), json!({"a": 1}));
        assert_eq!(parse_tool_arguments(&json!("{\"a\":2}")), json!({"a": 2}));
        assert_eq!(parse_tool_arguments(&json!("not-json")), json!({}));
    }

    #[test]
    fn compacts_old_verbose_tool_messages_and_preserves_recent_ones() {
        let big = "x".repeat((COMPACT_THRESHOLD_CHARS / 4) + 1000);
        let mut msgs: Vec<Value> = vec![json!({"role": "system", "content": "sys"})];
        for i in 0..10 {
            msgs.push(json!({"role": "tool", "content": format!("{i}:{big}")}));
        }
        compact_wire_messages(&mut msgs);
        let early = msgs[1]["content"].as_str().unwrap();
        assert!(early.contains("earlier tool output compacted"));
        let recent = msgs.last().unwrap()["content"].as_str().unwrap();
        assert!(!recent.contains("earlier tool output compacted"));
    }

    #[test]
    fn filters_coder_tool_definitions_by_permission_and_loads_project_instructions() {
        let ro = coder_tool_definitions(AgentPermission::ReadOnly, &[]);
        let ro_names: Vec<&str> = ro
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["function"]["name"].as_str())
            .collect();
        assert!(ro_names.contains(&"read_file"));
        assert!(!ro_names.contains(&"propose_edit"));
        assert!(!ro_names.contains(&"run_command"));

        let rw = coder_tool_definitions(AgentPermission::ReadWrite, &[]);
        let rw_names: Vec<&str> = rw
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["function"]["name"].as_str())
            .collect();
        assert!(rw_names.contains(&"propose_edit"));
        assert!(rw_names.contains(&"patch_file"));
        assert!(rw_names.contains(&"run_command"));

        let dir = tempdir().unwrap();
        std::fs::write(dir.path().join("BUZ.md"), "Always run cargo test.").unwrap();
        let (name, body) = load_project_instructions(dir.path()).unwrap();
        assert_eq!(name, "BUZ.md");
        assert!(body.contains("cargo test"));
    }

    #[test]
    fn executes_workspace_read_search_find_and_edit_preparation_tools() {
        let dir = tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/main.rs"), "fn main() {\n    println!(\"hello\");\n}\n").unwrap();
        let cfg = AppConfig::default();

        let listed = tool_list_files(&root, &cfg, &json!({})).unwrap();
        assert!(listed.contains("src/main.rs"));

        let found = tool_find_files(&root, &cfg, &json!({"pattern": "*.rs"})).unwrap();
        assert!(found.contains("src/main.rs"));

        let searched = tool_search_code(&root, &cfg, &json!({"query": "println"})).unwrap();
        assert!(searched.contains("src/main.rs"));

        let read = tool_read_file(&root, &json!({"path": "src/main.rs"})).unwrap();
        assert!(read.contains("fn main()"));

        let proposed = prepare_propose_edit(
            "req-1",
            0,
            &root,
            &json!({"path": "src/new.rs", "new_content": "pub fn hi() {}\n", "summary": "Add hi"}),
        )
        .unwrap();
        assert!(proposed.is_new_file);
        assert_eq!(proposed.rel_path, "src/new.rs");

        let patched = prepare_patch_file(
            "req-1",
            1,
            &root,
            &json!({"path": "src/main.rs", "search": "hello", "replace": "buz", "summary": "Rename"}),
        )
        .unwrap();
        assert!(patched.new_content.contains("buz"));
        assert!(!patched.is_new_file);
    }

    #[test]
    fn extracts_openai_and_ollama_usage_from_agent_turn_payloads() {
        let openai_payload = json!({
            "choices": [{ "message": { "role": "assistant", "content": "Done" } }],
            "usage": {
                "prompt_tokens": 2450,
                "completion_tokens": 310,
                "total_tokens": 2760,
                "prompt_tokens_details": { "cached_tokens": 1200 }
            }
        });
        let u1 = extract_openai_usage_from_value(&openai_payload).expect("openai usage");
        assert_eq!(u1.prompt_tokens, 2450);
        assert_eq!(u1.completion_tokens, 310);
        assert_eq!(u1.total_tokens, 2760);
        assert_eq!(u1.cached_tokens, Some(1200));

        let anthropic_style = json!({
            "usage": {
                "prompt_tokens": 900,
                "completion_tokens": 100,
                "cache_read_input_tokens": 450
            }
        });
        let u2 = extract_openai_usage_from_value(&anthropic_style).expect("computed total");
        assert_eq!(u2.total_tokens, 1000);
        assert_eq!(u2.cached_tokens, Some(450));

        let ollama_payload = json!({
            "message": { "role": "assistant", "content": "Hi" },
            "done": true,
            "prompt_eval_count": 1536,
            "eval_count": 256
        });
        let u3 = extract_ollama_usage_from_value(&ollama_payload).expect("ollama usage");
        assert_eq!(u3.prompt_tokens, 1536);
        assert_eq!(u3.completion_tokens, 256);
        assert_eq!(u3.total_tokens, 1792);
        assert_eq!(u3.cached_tokens, None);

        assert!(extract_openai_usage_from_value(&json!({})).is_none());
        assert!(extract_ollama_usage_from_value(&json!({"done": false})).is_none());
    }
}
