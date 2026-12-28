//! Buz IDE Smart Context & Large-Project Repository Indexer (`Repo Map v2.0`)
//!
//! Local-first, zero-cloud code intelligence engine inspired by Aider's
//! Personalized PageRank Repo Map and Infigraph's hybrid BM25 + symbol graph:
//! 1. Incremental mtime-cached workspace indexing (respecting `.gitignore` & `.buzignore`).
//! 2. Multi-language symbol definition & import/reference extraction.
//! 3. Directed cross-file dependency & symbol-reference graph.
//! 4. Personalized PageRank (power iteration) + BM25 + active-editor focus scoring.
//! 5. Token-budget binary-search fitting with compact signature rendering.

use crate::config::AppConfig;
use crate::workspace::{read_text_file, resolve_inside_workspace};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const MAX_INDEXED_FILES: usize = 4_000;
const MAX_FILE_BYTES: u64 = 512 * 1024; // 512 KB per source file
const MAX_SYMBOLS_PER_FILE: usize = 40;
const PAGERANK_DAMPING: f64 = 0.85;
const PAGERANK_ITERS: usize = 20;

const HEAVY_IGNORED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    ".git",
    ".next",
    ".nuxt",
    ".svelte-kit",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    "vendor",
    "coverage",
    ".cache",
    ".turbo",
    ".idea",
    ".vscode",
    "bin",
    "obj",
];

const CODE_EXTENSIONS: &[(&str, &str)] = &[
    (".rs", "Rust"),
    (".ts", "TypeScript"),
    (".tsx", "TypeScript"),
    (".js", "JavaScript"),
    (".jsx", "JavaScript"),
    (".mjs", "JavaScript"),
    (".cjs", "JavaScript"),
    (".py", "Python"),
    (".java", "Java"),
    (".go", "Go"),
    (".c", "C"),
    (".h", "C/C++"),
    (".cpp", "C++"),
    (".cc", "C++"),
    (".hpp", "C++"),
    (".cs", "C#"),
    (".kt", "Kotlin"),
    (".swift", "Swift"),
    (".rb", "Ruby"),
    (".php", "PHP"),
    (".vue", "Vue"),
    (".svelte", "Svelte"),
    (".sql", "SQL"),
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolEntry {
    pub name: String,
    pub kind: String,
    pub line: usize,
    pub signature: String,
}

#[derive(Debug, Clone)]
pub struct IndexedFile {
    pub rel_path: String,
    pub language: String,
    pub mtime_secs: u64,
    pub byte_len: u64,
    pub line_count: usize,
    pub symbols: Vec<SymbolEntry>,
    pub imports: Vec<String>,
    pub term_freqs: HashMap<String, usize>,
    pub total_terms: usize,
}

#[derive(Debug, Clone, Default)]
pub struct WorkspaceRepoIndex {
    pub root_key: String,
    pub files: HashMap<String, IndexedFile>,
    pub total_edges: usize,
    pub indexed_at_ms: u64,
}

#[derive(Default)]
pub struct RepoIndexState {
    pub workspaces: Mutex<HashMap<String, WorkspaceRepoIndex>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RankedFileHit {
    pub path: String,
    pub language: String,
    pub score: f64,
    pub page_rank: f64,
    pub query_score: f64,
    pub symbol_count: usize,
    pub top_symbols: Vec<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoIndexStats {
    pub total_files: usize,
    pub total_symbols: usize,
    pub total_edges: usize,
    pub languages: HashMap<String, usize>,
    pub indexed_at_ms: u64,
    pub duration_ms: u64,
    pub cache_hits: usize,
    pub top_files: Vec<RankedFileHit>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartContextResult {
    pub repo_map_text: String,
    pub estimated_tokens: usize,
    pub token_budget: usize,
    pub ranked_files: Vec<RankedFileHit>,
    pub total_indexed_files: usize,
    pub total_indexed_symbols: usize,
    pub total_edges: usize,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn detect_code_language(rel_path: &str) -> Option<&'static str> {
    let lower = rel_path.to_ascii_lowercase();
    for (ext, lang) in CODE_EXTENSIONS {
        if lower.ends_with(ext) {
            return Some(lang);
        }
    }
    None
}

fn is_heavy_dir(name: &str) -> bool {
    HEAVY_IGNORED_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

fn extract_identifier_after(s: &str, prefix: &str) -> Option<String> {
    let rest = s.strip_prefix(prefix)?.trim_start();
    let ident: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '_')
        .collect();
    if ident.len() >= 2 {
        Some(ident)
    } else {
        None
    }
}

fn extract_symbols_and_imports(content: &str) -> (Vec<SymbolEntry>, Vec<String>) {
    let mut symbols = Vec::new();
    let mut imports = Vec::new();

    const RULES: &[(&str, &str)] = &[
        ("pub async fn ", "fn"),
        ("pub fn ", "fn"),
        ("async fn ", "fn"),
        ("fn ", "fn"),
        ("pub struct ", "struct"),
        ("struct ", "struct"),
        ("pub enum ", "enum"),
        ("enum ", "enum"),
        ("pub trait ", "trait"),
        ("trait ", "trait"),
        ("impl ", "impl"),
        ("export default async function ", "function"),
        ("export default function ", "function"),
        ("export async function ", "function"),
        ("export function ", "function"),
        ("export default class ", "class"),
        ("export class ", "class"),
        ("export interface ", "interface"),
        ("export type ", "type"),
        ("export enum ", "enum"),
        ("export const ", "const"),
        ("async function ", "function"),
        ("function ", "function"),
        ("class ", "class"),
        ("interface ", "interface"),
        ("type ", "type"),
        ("async def ", "def"),
        ("def ", "def"),
        ("func ", "func"),
        ("public class ", "class"),
        ("public interface ", "interface"),
        ("public record ", "record"),
        ("public enum ", "enum"),
        ("public static ", "method"),
    ];

    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("//")
            || trimmed.starts_with('#') && !trimmed.starts_with("#include")
            || trimmed.starts_with("/*")
            || trimmed.starts_with('*')
        {
            continue;
        }

        // Import / use / include hints for dependency edges
        if trimmed.starts_with("import ")
            || trimmed.starts_with("from ")
            || trimmed.starts_with("use ")
            || trimmed.starts_with("#include ")
            || trimmed.contains("require(")
        {
            if let Some(quoted) = extract_import_target(trimmed) {
                imports.push(quoted);
            }
        }

        let leading_spaces = line.len().saturating_sub(line.trim_start().len());
        if leading_spaces > 4 || trimmed.len() > 160 {
            continue;
        }

        if symbols.len() < MAX_SYMBOLS_PER_FILE {
            for (prefix, kind) in RULES {
                if let Some(name) = extract_identifier_after(trimmed, prefix) {
                    let sig: String = trimmed.chars().take(100).collect();
                    symbols.push(SymbolEntry {
                        name,
                        kind: (*kind).to_string(),
                        line: idx + 1,
                        signature: sig,
                    });
                    break;
                }
            }
        }
    }

    (symbols, imports)
}

fn extract_import_target(line: &str) -> Option<String> {
    // Quoted import path: import ... from "@/lib/themeContract" or #include "foo.h"
    for quote in ['"', '\''] {
        if let Some(start) = line.find(quote) {
            let rest = &line[start + 1..];
            if let Some(end) = rest.find(quote) {
                let candidate = rest[..end].trim();
                if !candidate.is_empty() {
                    return Some(candidate.to_string());
                }
            }
        }
    }
    // Rust `use crate::foo::bar;` or Python `from pkg.mod import x`
    if let Some(rest) = line.strip_prefix("use ") {
        let cleaned = rest.trim_end_matches(';').trim();
        if !cleaned.is_empty() {
            return Some(cleaned.to_string());
        }
    }
    if let Some(rest) = line.strip_prefix("from ") {
        if let Some(mod_part) = rest.split_whitespace().next() {
            if !mod_part.is_empty() {
                return Some(mod_part.to_string());
            }
        }
    }
    None
}

fn tokenize_identifiers(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            cur.push(ch);
        } else if !cur.is_empty() {
            push_split_tokens(&cur, &mut out);
            cur.clear();
        }
    }
    if !cur.is_empty() {
        push_split_tokens(&cur, &mut out);
    }
    out
}

fn push_split_tokens(raw: &str, out: &mut Vec<String>) {
    if raw.len() < 2 {
        return;
    }
    let lower = raw.to_ascii_lowercase();
    if is_stopword(&lower) {
        return;
    }
    out.push(lower.clone());
    // Also split snake_case and camelCase sub-tokens for smarter recall
    for part in raw.split('_') {
        if part.len() >= 2 {
            let mut sub = String::new();
            for ch in part.chars() {
                if ch.is_ascii_uppercase() && sub.len() >= 2 {
                    let s_low = sub.to_ascii_lowercase();
                    if !is_stopword(&s_low) && s_low != lower {
                        out.push(s_low);
                    }
                    sub.clear();
                }
                sub.push(ch);
            }
            if sub.len() >= 2 {
                let s_low = sub.to_ascii_lowercase();
                if !is_stopword(&s_low) && s_low != lower {
                    out.push(s_low);
                }
            }
        }
    }
}

fn is_stopword(w: &str) -> bool {
    matches!(
        w,
        "const"
            | "let"
            | "var"
            | "return"
            | "true"
            | "false"
            | "null"
            | "none"
            | "self"
            | "this"
            | "from"
            | "import"
            | "export"
            | "default"
            | "function"
            | "class"
            | "struct"
            | "enum"
            | "trait"
            | "impl"
            | "pub"
            | "async"
            | "await"
            | "string"
            | "number"
            | "boolean"
            | "void"
            | "else"
            | "elif"
            | "with"
            | "into"
            | "that"
            | "have"
            | "what"
            | "when"
            | "where"
            | "which"
            | "about"
            | "there"
            | "their"
    )
}

fn build_file_term_freqs(content: &str) -> (HashMap<String, usize>, usize) {
    let mut freqs = HashMap::new();
    let mut total = 0usize;
    for tok in tokenize_identifiers(content) {
        *freqs.entry(tok).or_insert(0) += 1;
        total += 1;
        if total >= 6_000 {
            break;
        }
    }
    (freqs, total)
}

fn file_stem_key(rel_path: &str) -> String {
    let norm = rel_path.replace('\\', "/");
    let fname = norm.rsplit('/').next().unwrap_or(&norm);
    match fname.rfind('.') {
        Some(idx) if idx > 0 => fname[..idx].to_ascii_lowercase(),
        _ => fname.to_ascii_lowercase(),
    }
}

fn load_buzignore_patterns(root: &Path) -> Vec<String> {
    let path = root.join(".buzignore");
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    raw.lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| l.trim_end_matches('/').to_string())
        .collect()
}

/// Incrementally builds or refreshes the cached workspace repository index.
pub fn build_or_refresh_index(
    state: &RepoIndexState,
    root: &Path,
    cfg: &AppConfig,
) -> Result<RepoIndexStats, String> {
    let started = Instant::now();
    let root_key = root.to_string_lossy().to_string();

    let prev_files = {
        let guard = state
            .workspaces
            .lock()
            .map_err(|_| "Failed to lock repo index state".to_string())?;
        guard
            .get(&root_key)
            .map(|w| w.files.clone())
            .unwrap_or_default()
    };

    let mut ignore_patterns = cfg.workspace.ignore_patterns.clone();
    ignore_patterns.extend(load_buzignore_patterns(root));

    let mut builder = WalkBuilder::new(root);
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
            if is_heavy_dir(&name) {
                return false;
            }
            !ignore_patterns
                .iter()
                .any(|p| p == name.as_ref() || p.ends_with(&format!("/{name}")))
        });

    let mut next_files: HashMap<String, IndexedFile> = HashMap::new();
    let mut cache_hits = 0usize;

    for entry in builder.build().flatten() {
        if next_files.len() >= MAX_INDEXED_FILES {
            break;
        }
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let Ok((safe_path, rel)) = resolve_inside_workspace(root, entry.path(), false) else {
            continue;
        };
        let Some(language) = detect_code_language(&rel) else {
            continue;
        };
        let Ok(meta) = std::fs::metadata(&safe_path) else {
            continue;
        };
        let byte_len = meta.len();
        if byte_len > MAX_FILE_BYTES {
            continue;
        }
        let mtime_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);

        if let Some(prev) = prev_files.get(&rel) {
            if prev.mtime_secs == mtime_secs && prev.byte_len == byte_len {
                next_files.insert(rel, prev.clone());
                cache_hits += 1;
                continue;
            }
        }

        let Ok(content) = read_text_file(&safe_path) else {
            continue;
        };
        let line_count = content.lines().count();
        let (symbols, imports) = extract_symbols_and_imports(&content);
        let (term_freqs, total_terms) = build_file_term_freqs(&content);

        next_files.insert(
            rel.clone(),
            IndexedFile {
                rel_path: rel,
                language: language.to_string(),
                mtime_secs,
                byte_len,
                line_count,
                symbols,
                imports,
                term_freqs,
                total_terms,
            },
        );
    }

    let (_, edge_count) = build_dependency_graph(&next_files);
    let indexed_at_ms = now_ms();

    let mut languages: HashMap<String, usize> = HashMap::new();
    let mut total_symbols = 0usize;
    for f in next_files.values() {
        *languages.entry(f.language.clone()).or_insert(0) += 1;
        total_symbols += f.symbols.len();
    }

    let ws_index = WorkspaceRepoIndex {
        root_key: root_key.clone(),
        files: next_files,
        total_edges: edge_count,
        indexed_at_ms,
    };

    let top_files = rank_files(&ws_index, "", None, &[], None)
        .into_iter()
        .take(8)
        .collect();
    let total_files = ws_index.files.len();

    {
        let mut guard = state
            .workspaces
            .lock()
            .map_err(|_| "Failed to lock repo index state".to_string())?;
        guard.insert(root_key, ws_index);
    }

    Ok(RepoIndexStats {
        total_files,
        total_symbols,
        total_edges: edge_count,
        languages,
        indexed_at_ms,
        duration_ms: started.elapsed().as_millis() as u64,
        cache_hits,
        top_files,
    })
}

/// Builds a weighted directed graph: `src_idx -> Vec<(dst_idx, weight)>`
type DependencyGraph = (Vec<(String, Vec<(usize, f64)>)>, usize);

fn build_dependency_graph(
    files: &HashMap<String, IndexedFile>,
) -> DependencyGraph {
    let mut sorted_paths: Vec<String> = files.keys().cloned().collect();
    sorted_paths.sort();

    let n = sorted_paths.len();
    let mut stem_to_indices: HashMap<String, Vec<usize>> = HashMap::new();
    let mut symbol_to_indices: HashMap<String, Vec<usize>> = HashMap::new();

    for (idx, path) in sorted_paths.iter().enumerate() {
        let stem = file_stem_key(path);
        if stem.len() >= 3 && stem != "index" && stem != "mod" && stem != "main" {
            stem_to_indices.entry(stem).or_default().push(idx);
        }
        if let Some(file) = files.get(path) {
            for sym in &file.symbols {
                let lower = sym.name.to_ascii_lowercase();
                if lower.len() >= 4 && !is_stopword(&lower) {
                    let list = symbol_to_indices.entry(lower).or_default();
                    if list.len() <= 5 && !list.contains(&idx) {
                        list.push(idx);
                    }
                }
            }
        }
    }

    let mut adj: Vec<(String, Vec<(usize, f64)>)> = Vec::with_capacity(n);
    let mut total_edges = 0usize;

    for (src_idx, path) in sorted_paths.iter().enumerate() {
        let mut weights: HashMap<usize, f64> = HashMap::new();
        if let Some(file) = files.get(path) {
            // 1. Explicit import edges (strong weight = 3.0)
            for imp in &file.imports {
                let tail = imp
                    .rsplit(['/', ':', '.'])
                    .find(|s| !s.is_empty() && *s != "ts" && *s != "tsx" && *s != "js" && *s != "rs")
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if let Some(targets) = stem_to_indices.get(&tail) {
                    for &dst in targets {
                        if dst != src_idx {
                            *weights.entry(dst).or_insert(0.0) += 3.0;
                        }
                    }
                }
            }

            // 2. Symbol reference edges (weight = 1.0 per unique referenced symbol, capped at 5.0 per target)
            for term in file.term_freqs.keys() {
                if let Some(targets) = symbol_to_indices.get(term) {
                    for &dst in targets {
                        if dst != src_idx {
                            let entry = weights.entry(dst).or_insert(0.0);
                            if *entry < 8.0 {
                                *entry += 1.0;
                            }
                        }
                    }
                }
            }
        }
        let edges: Vec<(usize, f64)> = weights.into_iter().collect();
        total_edges += edges.len();
        adj.push((path.clone(), edges));
    }

    (adj, total_edges)
}

fn compute_personalized_pagerank(
    adj: &[(String, Vec<(usize, f64)>)],
    personalization: &[f64],
) -> Vec<f64> {
    let n = adj.len();
    if n == 0 {
        return Vec::new();
    }
    let p_sum: f64 = personalization.iter().sum();
    let p: Vec<f64> = if p_sum > 0.0 {
        personalization.iter().map(|v| v / p_sum).collect()
    } else {
        vec![1.0 / n as f64; n]
    };

    let mut rank = p.clone();
    let out_sums: Vec<f64> = adj
        .iter()
        .map(|(_, edges)| edges.iter().map(|(_, w)| *w).sum())
        .collect();

    for _ in 0..PAGERANK_ITERS {
        let mut next = vec![0.0; n];
        let mut dangling_mass = 0.0;
        for (i, (_, edges)) in adj.iter().enumerate() {
            if out_sums[i] <= 0.0 {
                dangling_mass += rank[i];
            } else {
                let share = rank[i] / out_sums[i];
                for &(dst, w) in edges {
                    next[dst] += PAGERANK_DAMPING * share * w;
                }
            }
        }
        for i in 0..n {
            next[i] += (1.0 - PAGERANK_DAMPING) * p[i] + PAGERANK_DAMPING * dangling_mass * p[i];
        }
        rank = next;
    }
    rank
}

fn rank_files(
    index: &WorkspaceRepoIndex,
    query: &str,
    active_file: Option<&str>,
    open_files: &[String],
    subdir: Option<&str>,
) -> Vec<RankedFileHit> {
    let (adj, _) = build_dependency_graph(&index.files);
    let n = adj.len();
    if n == 0 {
        return Vec::new();
    }

    let query_terms: Vec<String> = {
        let mut seen = HashSet::new();
        tokenize_identifiers(query)
            .into_iter()
            .filter(|t| seen.insert(t.clone()))
            .collect()
    };

    // Document frequencies for BM25
    let mut doc_freq: HashMap<String, usize> = HashMap::new();
    let mut total_doc_terms = 0usize;
    for (path, _) in &adj {
        if let Some(f) = index.files.get(path) {
            total_doc_terms += f.total_terms;
            for qt in &query_terms {
                if f.term_freqs.contains_key(qt) {
                    *doc_freq.entry(qt.clone()).or_insert(0) += 1;
                }
            }
        }
    }
    let avg_dl = (total_doc_terms as f64 / n.max(1) as f64).max(1.0);
    let norm_active = active_file.map(|s| s.replace('\\', "/"));
    let open_set: HashSet<String> = open_files.iter().map(|s| s.replace('\\', "/")).collect();

    let mut personalization = vec![1.0; n];
    let mut query_scores = vec![0.0; n];
    let mut reasons = vec![String::from("Architectural hub"); n];

    for (i, (path, _)) in adj.iter().enumerate() {
        let Some(file) = index.files.get(path) else {
            continue;
        };
        let norm_path = path.replace('\\', "/");
        let lower_path = norm_path.to_ascii_lowercase();

        if norm_active.as_deref() == Some(norm_path.as_str()) {
            personalization[i] += 5.0;
            reasons[i] = "Active editor file".to_string();
        } else if open_set.contains(&norm_path) {
            personalization[i] += 2.5;
            reasons[i] = "Open editor tab".to_string();
        }

        if !query_terms.is_empty() {
            let mut bm25 = 0.0;
            let mut exact_sym_hits = 0usize;
            let mut path_hits = 0usize;
            for qt in &query_terms {
                if lower_path.contains(qt) {
                    path_hits += 1;
                }
                if file
                    .symbols
                    .iter()
                    .any(|s| s.name.to_ascii_lowercase().contains(qt))
                {
                    exact_sym_hits += 1;
                }
                if let Some(&tf) = file.term_freqs.get(qt) {
                    let df = *doc_freq.get(qt).unwrap_or(&1) as f64;
                    let idf = ((n as f64 - df + 0.5) / (df + 0.5) + 1.0).ln().max(0.1);
                    let dl = file.total_terms.max(1) as f64;
                    let k1 = 1.2;
                    let b = 0.75;
                    let tf_f = tf as f64;
                    bm25 += idf * (tf_f * (k1 + 1.0)) / (tf_f + k1 * (1.0 - b + b * (dl / avg_dl)));
                }
            }
            let q_score = bm25 + (exact_sym_hits as f64 * 4.5) + (path_hits as f64 * 2.5);
            query_scores[i] = q_score;
            if q_score > 0.0 {
                personalization[i] += q_score.min(12.0);
                if exact_sym_hits > 0 {
                    reasons[i] = "Matches query symbol".to_string();
                } else if path_hits > 0 {
                    reasons[i] = "Matches query path".to_string();
                } else {
                    reasons[i] = "BM25 content match".to_string();
                }
            }
        }
    }

    let pr = compute_personalized_pagerank(&adj, &personalization);
    let max_pr = pr.iter().copied().fold(0.0_f64, f64::max).max(1e-9);
    let max_q = query_scores.iter().copied().fold(0.0_f64, f64::max).max(1.0);

    let norm_subdir = subdir
        .map(|s| s.trim().replace('\\', "/").trim_matches('/').to_string())
        .filter(|s| !s.is_empty() && s != ".");

    let mut hits = Vec::new();
    for (i, (path, _)) in adj.iter().enumerate() {
        if let Some(ref sd) = norm_subdir {
            let np = path.replace('\\', "/");
            if !np.starts_with(&format!("{sd}/")) && np != *sd {
                continue;
            }
        }
        let Some(file) = index.files.get(path) else {
            continue;
        };
        let pr_norm = pr[i] / max_pr;
        let q_norm = if query_terms.is_empty() {
            0.0
        } else {
            query_scores[i] / max_q
        };
        let combined = if query_terms.is_empty() {
            pr_norm
        } else {
            (0.45 * pr_norm) + (0.55 * q_norm)
        };

        hits.push(RankedFileHit {
            path: path.clone(),
            language: file.language.clone(),
            score: (combined * 1000.0).round() / 1000.0,
            page_rank: (pr_norm * 1000.0).round() / 1000.0,
            query_score: (q_norm * 1000.0).round() / 1000.0,
            symbol_count: file.symbols.len(),
            top_symbols: file
                .symbols
                .iter()
                .take(4)
                .map(|s| s.name.clone())
                .collect(),
            reason: reasons[i].clone(),
        });
    }

    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.path.cmp(&b.path))
    });
    hits
}

fn render_map_for_count(
    index: &WorkspaceRepoIndex,
    ranked: &[RankedFileHit],
    count: usize,
    max_syms_per_file: usize,
) -> String {
    let mut out = String::new();
    for hit in ranked.iter().take(count) {
        let Some(file) = index.files.get(&hit.path) else {
            continue;
        };
        out.push_str(&format!("{} ({})\n", file.rel_path, file.language));
        for sym in file.symbols.iter().take(max_syms_per_file) {
            out.push_str(&format!("  L{}: {}\n", sym.line, sym.signature));
        }
        if file.symbols.len() > max_syms_per_file {
            out.push_str(&format!(
                "  ⋮ (+{} more symbols)\n",
                file.symbols.len() - max_syms_per_file
            ));
        }
    }
    out
}

fn estimate_tokens(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

/// Queries the cached (or freshly built) index and binary-search fits the
/// highest-ranked files + symbols into `token_budget`.
#[allow(clippy::too_many_arguments)]
pub fn query_smart_context(
    state: &RepoIndexState,
    root: &Path,
    cfg: &AppConfig,
    query: &str,
    active_file: Option<&str>,
    open_files: &[String],
    subdir: Option<&str>,
    token_budget: usize,
) -> Result<SmartContextResult, String> {
    let root_key = root.to_string_lossy().to_string();
    let needs_build = {
        let guard = state
            .workspaces
            .lock()
            .map_err(|_| "Failed to lock repo index state".to_string())?;
        !guard.contains_key(&root_key)
    };
    if needs_build {
        let _ = build_or_refresh_index(state, root, cfg)?;
    }

    let ws_index = {
        let guard = state
            .workspaces
            .lock()
            .map_err(|_| "Failed to lock repo index state".to_string())?;
        guard
            .get(&root_key)
            .cloned()
            .ok_or_else(|| "Workspace repo index unavailable".to_string())?
    };

    let budget = token_budget.clamp(250, 6_000);
    let ranked = rank_files(&ws_index, query, active_file, open_files, subdir);
    let total_indexed_files = ws_index.files.len();
    let total_indexed_symbols: usize = ws_index.files.values().map(|f| f.symbols.len()).sum();

    if ranked.is_empty() {
        return Ok(SmartContextResult {
            repo_map_text: "(No indexed source files in workspace)".to_string(),
            estimated_tokens: 8,
            token_budget: budget,
            ranked_files: Vec::new(),
            total_indexed_files,
            total_indexed_symbols,
            total_edges: ws_index.total_edges,
        });
    }

    // Binary search for the maximum number of top-ranked files that fit in `budget`
    let max_syms = if budget >= 1_600 { 14 } else { 9 };
    let mut lo = 1usize;
    let mut hi = ranked.len().min(80);
    let mut best_count = 1usize;
    let mut best_text = render_map_for_count(&ws_index, &ranked, 1, max_syms);

    while lo <= hi {
        let mid = lo + (hi - lo) / 2;
        let candidate = render_map_for_count(&ws_index, &ranked, mid, max_syms);
        if estimate_tokens(&candidate) <= budget {
            best_count = mid;
            best_text = candidate;
            lo = mid + 1;
        } else {
            if mid == 1 {
                break;
            }
            hi = mid - 1;
        }
    }

    if best_count < ranked.len() {
        best_text.push_str(&format!(
            "⋮ ({} more indexed files omitted to fit ~{} token budget)\n",
            ranked.len() - best_count,
            budget
        ));
    }

    let estimated_tokens = estimate_tokens(&best_text);
    Ok(SmartContextResult {
        repo_map_text: best_text,
        estimated_tokens,
        token_budget: budget,
        ranked_files: ranked.into_iter().take(15).collect(),
        total_indexed_files,
        total_indexed_symbols,
        total_edges: ws_index.total_edges,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pagerank_prioritizes_central_imported_hub_and_query_symbol() {
        let mut files = HashMap::new();
        let make_file = |path: &str, content: &str| {
            let (symbols, imports) = extract_symbols_and_imports(content);
            let (term_freqs, total_terms) = build_file_term_freqs(content);
            IndexedFile {
                rel_path: path.to_string(),
                language: "TypeScript".to_string(),
                mtime_secs: 1,
                byte_len: content.len() as u64,
                line_count: content.lines().count(),
                symbols,
                imports,
                term_freqs,
                total_terms,
            }
        };

        files.insert(
            "src/auth.ts".into(),
            make_file(
                "src/auth.ts",
                "export function verifyJwtToken(token: string) { return true; }\nexport interface AuthSession { userId: string; }",
            ),
        );
        files.insert(
            "src/api.ts".into(),
            make_file(
                "src/api.ts",
                "import { verifyJwtToken } from './auth';\nexport function handleRequest() { return verifyJwtToken('x'); }",
            ),
        );
        files.insert(
            "src/ui.ts".into(),
            make_file(
                "src/ui.ts",
                "import { verifyJwtToken } from './auth';\nexport function renderHeader() { return verifyJwtToken('y'); }",
            ),
        );
        files.insert(
            "src/misc.ts".into(),
            make_file("src/misc.ts", "export function formatDate() { return '2026'; }"),
        );

        let ws = WorkspaceRepoIndex {
            root_key: "test".into(),
            files,
            total_edges: 2,
            indexed_at_ms: 0,
        };

        let ranked_no_query = rank_files(&ws, "", None, &[], None);
        assert_eq!(ranked_no_query[0].path, "src/auth.ts");

        let ranked_query = rank_files(&ws, "formatDate", None, &[], None);
        assert_eq!(ranked_query[0].path, "src/misc.ts");
    }

    #[test]
    fn detects_languages_heavy_dirs_and_splits_identifiers_cleanly() {
        assert_eq!(detect_code_language("src/main.rs"), Some("Rust"));
        assert_eq!(detect_code_language("src/App.tsx"), Some("TypeScript"));
        assert_eq!(detect_code_language("script.py"), Some("Python"));
        assert_eq!(detect_code_language("Main.java"), Some("Java"));
        assert_eq!(detect_code_language("image.png"), None);

        assert!(is_heavy_dir("node_modules"));
        assert!(is_heavy_dir("target"));
        assert!(!is_heavy_dir("src"));

        let tokens = tokenize_identifiers("const x = return verifyJwtToken user_profile");
        assert!(tokens.contains(&"verify".to_string()));
        assert!(tokens.contains(&"jwt".to_string()));
        assert!(tokens.contains(&"token".to_string()));
        assert!(tokens.contains(&"profile".to_string()));
        assert!(!tokens.contains(&"const".to_string()));
        assert!(!tokens.contains(&"return".to_string()));
        assert!(!tokens.contains(&"x".to_string()));
    }

    #[test]
    fn extracts_symbols_and_imports_for_rust_ts_and_python() {
        let rust_src = "use crate::auth::verify;\npub struct TokenStore {}\npub async fn refresh_token() {}\n";
        let (r_syms, r_imps) = extract_symbols_and_imports(rust_src);
        assert!(r_syms.iter().any(|s| s.name == "TokenStore"));
        assert!(r_syms.iter().any(|s| s.name == "refresh_token"));
        assert!(!r_imps.is_empty());

        let py_src = "from utils.crypto import hash_pw\nclass SessionManager:\n    def create_session(self):\n        pass\n";
        let (p_syms, p_imps) = extract_symbols_and_imports(py_src);
        assert!(p_syms.iter().any(|s| s.name == "SessionManager"));
        assert!(p_syms.iter().any(|s| s.name == "create_session"));
        assert!(p_imps.iter().any(|i| i.contains("crypto")));
    }

    #[test]
    fn builds_refreshes_and_queries_smart_context_with_buzignore_and_budget() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("ignored_dir")).unwrap();
        std::fs::write(root.join(".buzignore"), "# comment\nignored_dir\n").unwrap();
        std::fs::write(
            root.join("src/auth.ts"),
            "export function verifySession(id: string) { return id.length > 0; }\n",
        )
        .unwrap();
        std::fs::write(
            root.join("src/server.ts"),
            "import { verifySession } from './auth';\nexport function startServer() { return verifySession('1'); }\n",
        )
        .unwrap();
        std::fs::write(root.join("ignored_dir/skip.ts"), "export function shouldSkip() {}\n").unwrap();

        let state = RepoIndexState::default();
        let cfg = AppConfig::default();
        let summary1 = build_or_refresh_index(&state, &root, &cfg).expect("build index");
        assert_eq!(summary1.total_files, 2);
        assert!(summary1.total_symbols >= 2);

        // Incremental refresh with no changes preserves count and hits cache
        let summary2 = build_or_refresh_index(&state, &root, &cfg).expect("refresh index");
        assert_eq!(summary2.total_files, 2);
        assert_eq!(summary2.cache_hits, 2);

        // Query smart context with token budget prioritizes matching symbol
        let ctx = query_smart_context(
            &state,
            &root,
            &cfg,
            "verifySession",
            Some("src/server.ts"),
            &[],
            None,
            1200,
        )
        .expect("query smart context");
        assert!(ctx.estimated_tokens <= 1200);
        assert!(ctx.repo_map_text.contains("auth.ts"));
        assert!(!ctx.repo_map_text.contains("shouldSkip"));

        // Deleting a file removes it on refresh
        std::fs::remove_file(root.join("src/server.ts")).unwrap();
        let summary3 = build_or_refresh_index(&state, &root, &cfg).expect("refresh after delete");
        assert_eq!(summary3.total_files, 1);
    }

}
