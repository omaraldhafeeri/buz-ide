use ignore::WalkBuilder;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum WorkspaceError {
    #[error("Workspace path does not exist or is not a directory: {0}")]
    InvalidRoot(PathBuf),
    #[error("Failed to read file {path}: {source}")]
    Read {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("Failed to write file {path}: {source}")]
    Write {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("Cannot open binary or compiled file in the text editor: {0}")]
    NonUtf8(PathBuf),
    #[error("Access denied: path is outside the active workspace: {0}")]
    OutsideWorkspace(PathBuf),
    #[error("Access denied: protected workspace path cannot be accessed by the AI agent: {0}")]
    ProtectedPath(String),
}

/// Tracks the canonical root directory of the currently open workspace folder.
/// All AI agent / tool file operations must validate paths against this root.
#[derive(Default)]
pub struct ActiveWorkspaceState {
    root: Mutex<Option<PathBuf>>,
}

impl ActiveWorkspaceState {
    pub fn set_root(&self, path: &Path) -> Result<PathBuf, WorkspaceError> {
        if !path.exists() || !path.is_dir() {
            return Err(WorkspaceError::InvalidRoot(path.to_path_buf()));
        }
        let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        if let Ok(mut guard) = self.root.lock() {
            *guard = Some(canonical.clone());
        }
        Ok(canonical)
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.root.lock() {
            *guard = None;
        }
    }

    pub fn get_root(&self) -> Option<PathBuf> {
        self.root.lock().ok().and_then(|g| g.clone())
    }
}

/// Returns true for sensitive internal/secret paths inside a workspace that AI agents
/// should not read or modify automatically (`.git`, `.env*`, private keys).
pub fn is_protected_workspace_path(rel_path: &Path) -> bool {
    for comp in rel_path.components() {
        let Component::Normal(os_name) = comp else {
            continue;
        };
        let lower = os_name.to_string_lossy().to_ascii_lowercase();
        if lower == ".git"
            || lower == ".buz"
            || lower == ".env"
            || lower.starts_with(".env.")
            || lower.ends_with(".pem")
            || lower.ends_with(".key")
            || lower.ends_with(".pfx")
            || lower.ends_with(".p12")
            || lower == "id_rsa"
            || lower == "id_ed25519"
        {
            return true;
        }
    }
    false
}

/// Strictly validates that `candidate` resolves inside `root` (defeating `..` traversal,
/// absolute path escapes, and symlinks/junctions pointing outside the workspace).
/// Returns `(resolved_path, normalized_relative_display_path)`.
pub fn resolve_inside_workspace(
    root: &Path,
    candidate: &Path,
    allow_protected: bool,
) -> Result<(PathBuf, String), WorkspaceError> {
    if !root.exists() || !root.is_dir() {
        return Err(WorkspaceError::InvalidRoot(root.to_path_buf()));
    }
    let canonical_root = fs::canonicalize(root).map_err(|source| WorkspaceError::Read {
        path: root.to_path_buf(),
        source,
    })?;

    let joined = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        canonical_root.join(candidate)
    };

    let resolved = if joined.exists() {
        fs::canonicalize(&joined).map_err(|source| WorkspaceError::Read {
            path: joined.clone(),
            source,
        })?
    } else {
        // For not-yet-existing files, canonicalize the nearest existing ancestor and
        // ensure all remaining segments are strictly normal components (no `..` or root).
        let mut tail: Vec<std::ffi::OsString> = Vec::new();
        let mut cursor = joined.as_path();
        while !cursor.exists() {
            let Some(name) = cursor.file_name() else {
                return Err(WorkspaceError::OutsideWorkspace(candidate.to_path_buf()));
            };
            tail.push(name.to_os_string());
            cursor = match cursor.parent() {
                Some(p) if !p.as_os_str().is_empty() => p,
                _ => return Err(WorkspaceError::OutsideWorkspace(candidate.to_path_buf())),
            };
        }
        let mut base = fs::canonicalize(cursor).map_err(|source| WorkspaceError::Read {
            path: cursor.to_path_buf(),
            source,
        })?;
        for seg in tail.into_iter().rev() {
            let seg_path = Path::new(&seg);
            if seg_path.components().any(|c| !matches!(c, Component::Normal(_))) {
                return Err(WorkspaceError::OutsideWorkspace(candidate.to_path_buf()));
            }
            base.push(seg);
        }
        base
    };

    let rel = resolved
        .strip_prefix(&canonical_root)
        .map_err(|_| WorkspaceError::OutsideWorkspace(candidate.to_path_buf()))?;

    let rel_display = rel
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/");

    if !allow_protected && is_protected_workspace_path(rel) {
        return Err(WorkspaceError::ProtectedPath(rel_display));
    }

    Ok((resolved, rel_display))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileNode>>,
}

fn is_ignored_name(name: &str, ignore_patterns: &[String]) -> bool {
    ignore_patterns.iter().any(|pat| pat == name)
}

/// Lists workspace files hierarchically while respecting `.gitignore` and custom `ignore_patterns`.
pub fn list_workspace_tree(
    root: &Path,
    respect_gitignore: bool,
    ignore_patterns: &[String],
) -> Result<Vec<FileNode>, WorkspaceError> {
    if !root.exists() || !root.is_dir() {
        return Err(WorkspaceError::InvalidRoot(root.to_path_buf()));
    }

    let patterns = ignore_patterns.to_vec();
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(respect_gitignore)
        .git_global(false)
        .git_exclude(false)
        .require_git(false)
        .filter_entry(move |entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            !is_ignored_name(&name, &patterns)
        });

    let mut children_map: HashMap<PathBuf, Vec<(PathBuf, bool)>> = HashMap::new();

    for result in builder.build().flatten() {
        if result.depth() == 0 {
            continue;
        }
        let path = result.path().to_path_buf();
        let is_dir = result.file_type().map(|ft| ft.is_dir()).unwrap_or(false);
        if let Some(parent) = path.parent() {
            children_map
                .entry(parent.to_path_buf())
                .or_default()
                .push((path, is_dir));
        }
    }

    fn build_nodes(
        dir: &Path,
        children_map: &HashMap<PathBuf, Vec<(PathBuf, bool)>>,
    ) -> Vec<FileNode> {
        let mut entries = children_map.get(dir).cloned().unwrap_or_default();
        entries.sort_by(|(pa, dir_a), (pb, dir_b)| {
            dir_b.cmp(dir_a).then_with(|| {
                let na = pa.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                let nb = pb.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                na.cmp(&nb)
            })
        });

        entries
            .into_iter()
            .map(|(path, is_dir)| {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let children = if is_dir {
                    Some(build_nodes(&path, children_map))
                } else {
                    None
                };
                FileNode {
                    name,
                    path: path.to_string_lossy().into_owned(),
                    is_dir,
                    children,
                }
            })
            .collect()
    }

    Ok(build_nodes(root, &children_map))
}

pub fn read_text_file(path: &Path) -> Result<String, WorkspaceError> {
    let bytes = fs::read(path).map_err(|source| WorkspaceError::Read {
        path: path.to_path_buf(),
        source,
    })?;
    String::from_utf8(bytes).map_err(|_| WorkspaceError::NonUtf8(path.to_path_buf()))
}

pub fn write_text_file(path: &Path, content: &str) -> Result<(), WorkspaceError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|source| WorkspaceError::Write {
                path: path.to_path_buf(),
                source,
            })?;
        }
    }
    fs::write(path, content).map_err(|source| WorkspaceError::Write {
        path: path.to_path_buf(),
        source,
    })
}


#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line: usize,
    pub column: usize,
    pub match_len: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileResult {
    pub path: String,
    pub relative_path: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSearchResult {
    pub files: Vec<SearchFileResult>,
    pub total_matches: usize,
    pub truncated: bool,
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn find_line_matches(
    line: &str,
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
) -> Vec<(usize, usize)> {
    if query.is_empty() {
        return Vec::new();
    }
    let haystack = if case_sensitive {
        line.to_string()
    } else {
        line.to_lowercase()
    };
    let needle = if case_sensitive {
        query.to_string()
    } else {
        query.to_lowercase()
    };

    let mut hits = Vec::new();
    let mut start_byte = 0usize;
    while start_byte <= haystack.len() {
        let Some(rel_idx) = haystack[start_byte..].find(&needle) else {
            break;
        };
        let byte_idx = start_byte + rel_idx;
        let end_byte = byte_idx + needle.len();

        let word_ok = if whole_word {
            let before_ok = haystack[..byte_idx]
                .chars()
                .next_back()
                .map(|c| !is_word_char(c))
                .unwrap_or(true);
            let after_ok = haystack[end_byte..]
                .chars()
                .next()
                .map(|c| !is_word_char(c))
                .unwrap_or(true);
            before_ok && after_ok
        } else {
            true
        };

        if word_ok {
            let col_chars = haystack[..byte_idx].chars().count() + 1;
            let len_chars = needle.chars().count();
            hits.push((col_chars, len_chars));
        }

        // Advance by at least one char to prevent infinite loops on Unicode
        if let Some(ch) = haystack[byte_idx..].chars().next() {
            start_byte = byte_idx + ch.len_utf8();
        } else {
            break;
        }
    }
    hits
}

pub fn search_workspace_files(
    root: &Path,
    query: &str,
    case_sensitive: bool,
    whole_word: bool,
    max_results: usize,
) -> Result<WorkspaceSearchResult, WorkspaceError> {
    let trimmed = query;
    if trimmed.is_empty() {
        return Ok(WorkspaceSearchResult {
            files: Vec::new(),
            total_matches: 0,
            truncated: false,
        });
    }

    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                ".git" | "node_modules" | "target" | "dist" | ".next" | "build" | "__pycache__" | ".venv"
            )
        });

    let mut files: Vec<SearchFileResult> = Vec::new();
    let mut total_matches = 0usize;
    let mut truncated = false;

    for entry in builder.build().flatten() {
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        if let Ok(meta) = std::fs::metadata(path) {
            if meta.len() > 2 * 1024 * 1024 {
                continue;
            }
        }
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        let check_len = bytes.len().min(1024);
        if bytes[..check_len].contains(&0) {
            continue;
        }
        let Ok(text) = std::str::from_utf8(&bytes) else {
            continue;
        };

        let mut file_matches: Vec<SearchMatch> = Vec::new();
        for (idx, line) in text.lines().enumerate() {
            let hits = find_line_matches(line, trimmed, case_sensitive, whole_word);
            for (col, match_len) in hits {
                let preview: String = line.chars().take(200).collect();
                file_matches.push(SearchMatch {
                    line: idx + 1,
                    column: col,
                    match_len,
                    preview,
                });
                total_matches += 1;
                if total_matches >= max_results {
                    truncated = true;
                    break;
                }
            }
            if truncated {
                break;
            }
        }

        if !file_matches.is_empty() {
            let rel = path
                .strip_prefix(root)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            files.push(SearchFileResult {
                path: path.to_string_lossy().into_owned(),
                relative_path: rel,
                matches: file_matches,
            });
        }

        if truncated {
            break;
        }
    }

    Ok(WorkspaceSearchResult {
        files,
        total_matches,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn respects_gitignore_and_ignore_patterns() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        fs::write(root.join(".gitignore"), "ignored.log\nsecret_dir/\n").unwrap();
        fs::write(root.join("ignored.log"), "do not include").unwrap();
        fs::create_dir_all(root.join("secret_dir")).unwrap();
        fs::write(root.join("secret_dir/key.txt"), "secret").unwrap();

        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "ignored").unwrap();

        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/main.rs"), "fn main() {}").unwrap();
        fs::write(root.join("README.md"), "# Hello").unwrap();

        let ignore_patterns = vec!["node_modules".into(), "target".into(), ".git".into()];
        let tree = list_workspace_tree(root, true, &ignore_patterns).unwrap();

        let names: Vec<&str> = tree.iter().map(|n| n.name.as_str()).collect();
        assert!(names.contains(&"src"));
        assert!(names.contains(&"README.md"));
        assert!(!names.contains(&"ignored.log"));
        assert!(!names.contains(&"secret_dir"));
        assert!(!names.contains(&"node_modules"));
    }

    #[test]
    fn sorts_directories_before_files() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("alpha.txt"), "a").unwrap();
        fs::create_dir_all(root.join("zeta_dir")).unwrap();
        fs::create_dir_all(root.join("beta_dir")).unwrap();
        fs::write(root.join("beta_dir/inner.py"), "print(1)").unwrap();

        let tree = list_workspace_tree(root, true, &[]).unwrap();
        let names: Vec<&str> = tree.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names, vec!["beta_dir", "zeta_dir", "alpha.txt"]);
        assert!(tree[0].is_dir);
        assert_eq!(tree[0].children.as_ref().unwrap()[0].name, "inner.py");
    }

    #[test]
    fn reads_and_writes_utf8_and_rejects_binary() {
        let dir = tempdir().unwrap();
        let text_file = dir.path().join("nested/hello.txt");
        write_text_file(&text_file, "مرحبا Buz IDE").unwrap();
        let content = read_text_file(&text_file).unwrap();
        assert_eq!(content, "مرحبا Buz IDE");

        let bin_file = dir.path().join("bin.dat");
        fs::write(&bin_file, [0xff, 0xfe, 0x00, 0x01]).unwrap();
        assert!(read_text_file(&bin_file).is_err());
    }

    #[test]
    fn workspace_guard_allows_inside_and_blocks_escapes_and_secrets() {
        let outer = tempdir().unwrap();
        let root = outer.path().join("project");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/Main.java"), "class Main {}").unwrap();
        fs::write(root.join(".env"), "SECRET=123").unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/config"), "[core]").unwrap();
        let outside = outer.path().join("outside.txt");
        fs::write(&outside, "private").unwrap();

        // Inside existing file
        let (_, rel) = resolve_inside_workspace(&root, &root.join("src/Main.java"), false).unwrap();
        assert_eq!(rel, "src/Main.java");

        // Inside new nested file
        let (_, rel_new) = resolve_inside_workspace(&root, Path::new("src/new/App.java"), false).unwrap();
        assert_eq!(rel_new, "src/new/App.java");

        // Path traversal rejected
        assert!(matches!(
            resolve_inside_workspace(&root, Path::new("../outside.txt"), false),
            Err(WorkspaceError::OutsideWorkspace(_))
        ));

        // Absolute path outside rejected
        assert!(matches!(
            resolve_inside_workspace(&root, &outside, false),
            Err(WorkspaceError::OutsideWorkspace(_))
        ));

        // Protected files rejected
        assert!(matches!(
            resolve_inside_workspace(&root, Path::new(".env"), false),
            Err(WorkspaceError::ProtectedPath(_))
        ));
        assert!(matches!(
            resolve_inside_workspace(&root, Path::new(".git/config"), false),
            Err(WorkspaceError::ProtectedPath(_))
        ));
    }
}
