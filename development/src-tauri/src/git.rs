use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::workspace::resolve_inside_workspace;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub orig_path: Option<String>,
    pub status: String, // "M" | "A" | "D" | "R" | "C" | "U" | "?"
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusResult {
    pub git_available: bool,
    pub is_repo: bool,
    pub repo_root: Option<String>,
    pub branch: String,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub staged: Vec<GitFileChange>,
    pub unstaged: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub author: String,
    pub relative_date: String,
    pub subject: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffResult {
    pub path: String,
    pub staged: bool,
    pub diff: String,
    pub is_binary: bool,
    pub additions: usize,
    pub deletions: usize,
}

fn build_git_command(root: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-c")
        .arg("core.quotepath=false")
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .current_dir(root);

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd
}

fn run_git_bytes(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let output = build_git_command(root, args)
        .output()
        .map_err(|e| format!("Failed to run git: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if msg.is_empty() {
            format!("git {} failed with status {}", args.join(" "), output.status)
        } else {
            msg
        });
    }

    Ok(output.stdout)
}

fn run_git_text(root: &Path, args: &[&str]) -> Result<String, String> {
    let bytes = run_git_bytes(root, args)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Resolves the top-level Git repository directory (`--show-toplevel`) so opening a
/// nested subfolder inside a Git repo still resolves all porcelain paths accurately.
pub fn resolve_git_toplevel(dir: &Path) -> Option<PathBuf> {
    let out = build_git_command(dir, &["rev-parse", "--show-toplevel"]).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if raw.is_empty() {
        return None;
    }
    #[cfg(target_os = "windows")]
    let normalized = raw.replace('/', "\\");
    #[cfg(not(target_os = "windows"))]
    let normalized = raw;
    Some(PathBuf::from(normalized))
}

pub fn parse_porcelain_v2_z(bytes: &[u8]) -> GitStatusResult {
    let mut branch = String::from("HEAD");
    let mut upstream: Option<String> = None;
    let mut ahead = 0u32;
    let mut behind = 0u32;
    let mut staged = Vec::new();
    let mut unstaged = Vec::new();

    let records: Vec<&[u8]> = bytes.split(|&b| b == 0).collect();
    let mut i = 0;
    while i < records.len() {
        let rec = records[i];
        i += 1;
        if rec.is_empty() {
            continue;
        }
        let line = String::from_utf8_lossy(rec);
        if let Some(rest) = line.strip_prefix("# branch.head ") {
            branch = rest.trim().to_string();
        } else if let Some(rest) = line.strip_prefix("# branch.upstream ") {
            let trimmed = rest.trim();
            if !trimmed.is_empty() {
                upstream = Some(trimmed.to_string());
            }
        } else if let Some(rest) = line.strip_prefix("# branch.ab ") {
            for part in rest.split_whitespace() {
                if let Some(a) = part.strip_prefix('+') {
                    ahead = a.parse().unwrap_or(0);
                } else if let Some(b) = part.strip_prefix('-') {
                    behind = b.parse().unwrap_or(0);
                }
            }
        } else if let Some(rest) = line.strip_prefix("? ") {
            if !rest.is_empty() {
                unstaged.push(GitFileChange {
                    path: rest.to_string(),
                    orig_path: None,
                    status: "?".into(),
                    staged: false,
                });
            }
        } else if line.starts_with("1 ") {
            // Format: 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
            let mut parts = line.splitn(9, ' ');
            let _tag = parts.next();
            let xy = parts.next().unwrap_or("..");
            for _ in 0..6 {
                let _ = parts.next();
            }
            if let Some(path) = parts.next() {
                let x = xy.chars().next().unwrap_or('.');
                let y = xy.chars().nth(1).unwrap_or('.');
                if x != '.' {
                    staged.push(GitFileChange {
                        path: path.to_string(),
                        orig_path: None,
                        status: x.to_string(),
                        staged: true,
                    });
                }
                if y != '.' {
                    unstaged.push(GitFileChange {
                        path: path.to_string(),
                        orig_path: None,
                        status: y.to_string(),
                        staged: false,
                    });
                }
            }
        } else if line.starts_with("2 ") {
            // Format: 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
            let orig_path = if i < records.len() {
                let orig = String::from_utf8_lossy(records[i]).into_owned();
                i += 1;
                if orig.is_empty() { None } else { Some(orig) }
            } else {
                None
            };
            let mut parts = line.splitn(10, ' ');
            let _tag = parts.next();
            let xy = parts.next().unwrap_or("..");
            for _ in 0..7 {
                let _ = parts.next();
            }
            if let Some(path) = parts.next() {
                let x = xy.chars().next().unwrap_or('.');
                let y = xy.chars().nth(1).unwrap_or('.');
                if x != '.' {
                    staged.push(GitFileChange {
                        path: path.to_string(),
                        orig_path: orig_path.clone(),
                        status: x.to_string(),
                        staged: true,
                    });
                }
                if y != '.' {
                    unstaged.push(GitFileChange {
                        path: path.to_string(),
                        orig_path,
                        status: y.to_string(),
                        staged: false,
                    });
                }
            }
        } else if line.starts_with("u ") {
            // Format: u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
            let mut parts = line.splitn(11, ' ');
            for _ in 0..10 {
                let _ = parts.next();
            }
            if let Some(path) = parts.next() {
                unstaged.push(GitFileChange {
                    path: path.to_string(),
                    orig_path: None,
                    status: "U".into(),
                    staged: false,
                });
            }
        }
    }

    GitStatusResult {
        git_available: true,
        is_repo: true,
        repo_root: None,
        branch,
        upstream,
        ahead,
        behind,
        staged,
        unstaged,
    }
}

pub fn git_status(root: &Path) -> GitStatusResult {
    let check = build_git_command(root, &["rev-parse", "--show-toplevel"]).output();
    let Ok(output) = check else {
        return GitStatusResult {
            git_available: false,
            is_repo: false,
            repo_root: None,
            branch: String::new(),
            upstream: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
        };
    };

    if !output.status.success() {
        return GitStatusResult {
            git_available: true,
            is_repo: false,
            repo_root: None,
            branch: String::new(),
            upstream: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
        };
    }

    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    match run_git_bytes(&repo_root, &["status", "--porcelain=v2", "--branch", "-z", "-uall"]) {
        Ok(bytes) => {
            let mut parsed = parse_porcelain_v2_z(&bytes);
            parsed.repo_root = Some(repo_root.to_string_lossy().into_owned());
            parsed
        }
        Err(_) => GitStatusResult {
            git_available: true,
            is_repo: false,
            repo_root: None,
            branch: String::new(),
            upstream: None,
            ahead: 0,
            behind: 0,
            staged: Vec::new(),
            unstaged: Vec::new(),
        },
    }
}

pub fn git_init(root: &Path) -> Result<String, String> {
    run_git_text(root, &["init"])
}

fn count_diff_stats(diff: &str) -> (usize, usize) {
    let mut additions = 0usize;
    let mut deletions = 0usize;
    for line in diff.lines() {
        if line.starts_with("+++") || line.starts_with("---") || line.starts_with("@@") {
            continue;
        }
        if line.starts_with('+') {
            additions += 1;
        } else if line.starts_with('-') {
            deletions += 1;
        }
    }
    (additions, deletions)
}

pub fn git_diff(root: &Path, rel_path: &str, staged: bool) -> Result<GitDiffResult, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let diff = if staged {
        run_git_text(&repo_root, &["diff", "--cached", "--no-color", "--", rel_path])?
    } else {
        run_git_text(&repo_root, &["diff", "--no-color", "--", rel_path])?
    };

    if !diff.trim().is_empty() {
        let is_binary = diff.contains("Binary files ") && diff.contains(" differ");
        let (additions, deletions) = count_diff_stats(&diff);
        const MAX_DIFF_LINES: usize = 4000;
        const MAX_DIFF_BYTES: usize = 256 * 1024;
        let final_diff = if diff.len() > MAX_DIFF_BYTES || diff.lines().count() > MAX_DIFF_LINES {
            let mut capped = String::new();
            for (idx, line) in diff.lines().enumerate() {
                if idx >= MAX_DIFF_LINES || capped.len() + line.len() > MAX_DIFF_BYTES {
                    capped.push_str("\n... [Diff truncated for performance — open file to inspect full changes]\n");
                    break;
                }
                capped.push_str(line);
                capped.push('\n');
            }
            capped
        } else {
            diff
        };
        return Ok(GitDiffResult {
            path: rel_path.to_string(),
            staged,
            diff: final_diff,
            is_binary,
            additions,
            deletions,
        });
    }

    // If unstaged diff is empty, this may be an untracked file — synthesize a unified added-file diff
    if !staged {
        let full = repo_root.join(rel_path);
        if full.is_file() {
            if let Ok(bytes) = std::fs::read(&full) {
                if bytes.len() > 512 * 1024 || bytes[..bytes.len().min(1024)].contains(&0) {
                    return Ok(GitDiffResult {
                        path: rel_path.to_string(),
                        staged,
                        diff: String::new(),
                        is_binary: true,
                        additions: 0,
                        deletions: 0,
                    });
                }
                if bytes.is_empty() {
                    return Ok(GitDiffResult {
                        path: rel_path.to_string(),
                        staged,
                        diff: "... [Empty new file (0 bytes)]\n".to_string(),
                        is_binary: false,
                        additions: 0,
                        deletions: 0,
                    });
                }
                if let Ok(text) = std::str::from_utf8(&bytes) {
                    let lines: Vec<&str> = text.lines().collect();
                    let mut synth = format!(
                        "--- /dev/null\n+++ b/{}\n@@ -0,0 +1,{} @@\n",
                        rel_path,
                        lines.len()
                    );
                    for l in &lines {
                        synth.push('+');
                        synth.push_str(l);
                        synth.push('\n');
                    }
                    return Ok(GitDiffResult {
                        path: rel_path.to_string(),
                        staged,
                        diff: synth,
                        is_binary: false,
                        additions: lines.len(),
                        deletions: 0,
                    });
                }
            }
        }
    }

    Ok(GitDiffResult {
        path: rel_path.to_string(),
        staged,
        diff: String::new(),
        is_binary: false,
        additions: 0,
        deletions: 0,
    })
}

pub fn git_stage(root: &Path, paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let mut args: Vec<&str> = vec!["add", "--"];
    for p in paths {
        args.push(p.as_str());
    }
    run_git_text(&repo_root, &args)?;
    Ok(())
}

pub fn git_stage_all(root: &Path) -> Result<(), String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    run_git_text(&repo_root, &["add", "-A"])?;
    Ok(())
}

pub fn git_unstage(root: &Path, paths: &[String]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let mut args: Vec<&str> = vec!["reset", "HEAD", "--"];
    for p in paths {
        args.push(p.as_str());
    }
    if run_git_text(&repo_root, &args).is_err() {
        // Fallback for unborn HEAD (brand new repo with 0 commits)
        let mut rm_args: Vec<&str> = vec!["rm", "--cached", "-r", "--"];
        for p in paths {
            rm_args.push(p.as_str());
        }
        run_git_text(&repo_root, &rm_args)?;
    }
    Ok(())
}

pub fn git_unstage_all(root: &Path) -> Result<(), String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    if run_git_text(&repo_root, &["reset", "HEAD"]).is_err() {
        let _ = run_git_text(&repo_root, &["rm", "--cached", "-r", "."]);
    }
    Ok(())
}

pub fn git_discard(root: &Path, rel_path: &str, untracked: bool) -> Result<(), String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    if untracked {
        let candidate = repo_root.join(rel_path);
        let (safe, _) = resolve_inside_workspace(&repo_root, &candidate, false).map_err(|e| e.to_string())?;
        if safe.is_dir() {
            std::fs::remove_dir_all(&safe).map_err(|e| format!("Failed to remove dir: {}", e))?;
        } else if safe.exists() {
            std::fs::remove_file(&safe).map_err(|e| format!("Failed to remove file: {}", e))?;
        }
        return Ok(());
    }
    run_git_text(&repo_root, &["checkout", "--", rel_path])?;
    Ok(())
}

pub fn git_commit(root: &Path, message: &str) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Commit message cannot be empty.".into());
    }
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    run_git_text(&repo_root, &["commit", "-m", trimmed])
}

pub fn git_branches(root: &Path) -> Result<Vec<GitBranchInfo>, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let out = run_git_text(&repo_root, &["branch", "--format=%(HEAD)\t%(refname:short)"])?;
    let mut branches = Vec::new();
    for line in out.lines() {
        if let Some((head, name)) = line.split_once('\t') {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                branches.push(GitBranchInfo {
                    name: trimmed.to_string(),
                    is_current: head.trim() == "*",
                });
            }
        }
    }
    Ok(branches)
}

pub fn git_checkout(root: &Path, branch: &str, create: bool) -> Result<String, String> {
    let trimmed = branch.trim();
    if trimmed.is_empty() {
        return Err("Branch name cannot be empty.".into());
    }
    if trimmed.starts_with('-') {
        return Err("Branch name cannot start with '-'.".into());
    }
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    if create {
        run_git_text(&repo_root, &["checkout", "-b", trimmed])
    } else {
        run_git_text(&repo_root, &["checkout", trimmed])
    }
}

pub fn git_pull(root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    run_git_text(&repo_root, &["pull"])
}

pub fn git_push(root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    match run_git_text(&repo_root, &["push"]) {
        Ok(out) => Ok(out),
        Err(err) if err.contains("has no upstream branch") || err.contains("set-upstream") => {
            let branch = run_git_text(&repo_root, &["rev-parse", "--abbrev-ref", "HEAD"])
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            if !branch.is_empty() && branch != "HEAD" {
                run_git_text(&repo_root, &["push", "-u", "origin", &branch])
            } else {
                Err(err)
            }
        }
        Err(err) => Err(err),
    }
}

pub fn git_fetch(root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    run_git_text(&repo_root, &["fetch", "--prune"])
}

pub fn git_log(root: &Path, limit: usize) -> Result<Vec<GitCommitEntry>, String> {
    let n_arg = format!("-n{}", limit.clamp(1, 50));
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let out = match run_git_text(
        &repo_root,
        &["log", &n_arg, "--format=%H\x1f%h\x1f%an\x1f%ar\x1f%s"],
    ) {
        Ok(s) => s,
        Err(_) => return Ok(Vec::new()), // Unborn HEAD (no commits yet)
    };

    let mut entries = Vec::new();
    for line in out.lines() {
        let cols: Vec<&str> = line.split('\x1f').collect();
        if cols.len() >= 5 {
            entries.push(GitCommitEntry {
                hash: cols[0].to_string(),
                short_hash: cols[1].to_string(),
                author: cols[2].to_string(),
                relative_date: cols[3].to_string(),
                subject: cols[4].to_string(),
            });
        }
    }
    Ok(entries)
}

pub fn git_diff_for_commit_message(root: &Path) -> Result<String, String> {
    let repo_root = resolve_git_toplevel(root).unwrap_or_else(|| root.to_path_buf());
    let staged = run_git_text(&repo_root, &["diff", "--cached", "--no-color"]).unwrap_or_default();
    let mut raw = if !staged.trim().is_empty() {
        staged
    } else {
        run_git_text(&repo_root, &["diff", "--no-color"]).unwrap_or_default()
    };
    if raw.trim().is_empty() {
        // Fallback: synthesize summary from untracked files (e.g. brand new repo or new files only)
        let st = git_status(root);
        let untracked: Vec<&GitFileChange> = st
            .unstaged
            .iter()
            .filter(|f| f.status == "?")
            .take(15)
            .collect();
        if !untracked.is_empty() {
            let mut synth = String::from("New untracked files:\n");
            for f in untracked {
                synth.push_str(&format!("+ {}\n", f.path));
                let full = repo_root.join(&f.path);
                if let Ok(bytes) = std::fs::read(&full) {
                    if bytes.len() <= 32 * 1024 && !bytes[..bytes.len().min(512)].contains(&0) {
                        if let Ok(text) = std::str::from_utf8(&bytes) {
                            for line in text.lines().take(20) {
                                synth.push_str("  + ");
                                synth.push_str(line);
                                synth.push('\n');
                            }
                        }
                    }
                }
            }
            raw = synth;
        }
    }
    if raw.trim().is_empty() {
        return Err("No staged, modified, or untracked changes available to summarize.".into());
    }
    let truncated: String = raw.chars().take(8000).collect();
    Ok(truncated)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain_v2_z_with_branches_renames_and_untracked() {
        let raw = b"# branch.oid abc123\x00# branch.head main\x00# branch.upstream origin/main\x00# branch.ab +2 -1\x001 M. N... 100644 100644 100644 a b src/app.ts\x001 .M N... 100644 100644 100644 a b src/my file.rs\x002 R. N... 100644 100644 100644 a b R100 src/new.ts\x00src/old.ts\x00? notes/todo.md\x00";
        let res = parse_porcelain_v2_z(raw);
        assert!(res.is_repo);
        assert_eq!(res.branch, "main");
        assert_eq!(res.upstream.as_deref(), Some("origin/main"));
        assert_eq!(res.ahead, 2);
        assert_eq!(res.behind, 1);
        assert_eq!(res.staged.len(), 2);
        assert_eq!(res.staged[0].path, "src/app.ts");
        assert_eq!(res.staged[1].path, "src/new.ts");
        assert_eq!(res.staged[1].orig_path.as_deref(), Some("src/old.ts"));
        assert_eq!(res.unstaged.len(), 2);
        assert_eq!(res.unstaged[0].path, "src/my file.rs");
        assert_eq!(res.unstaged[1].path, "notes/todo.md");
        assert_eq!(res.unstaged[1].status, "?");
    }

    #[test]
    fn counts_diff_stats_ignoring_file_headers() {
        let diff = "--- a/app.rs\n+++ b/app.rs\n@@ -1,2 +1,3 @@\n-let a = 1;\n+let a = 2;\n+let b = 3;\n let c = 4;\n";
        assert_eq!(count_diff_stats(diff), (2, 1));
    }

    #[test]
    fn parses_detached_head_and_unmerged_porcelain_entries() {
        let raw = b"# branch.oid deadbeef\0# branch.head (detached)\0u UU N... 100644 100644 100644 100644 a b c src/conflict.rs\0";
        let res = parse_porcelain_v2_z(raw);
        assert!(res.is_repo);
        assert_eq!(res.branch, "(detached)");
        assert_eq!(res.unstaged.len(), 1);
        assert_eq!(res.unstaged[0].status, "U");
        assert_eq!(res.unstaged[0].path, "src/conflict.rs");
    }

    #[test]
    fn runs_full_real_git_repo_lifecycle_in_tempdir() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();

        // Non-repo directory reports is_repo = false
        let non_repo = git_status(&root);
        assert!(!non_repo.is_repo);

        // git_init creates a valid repository
        git_init(&root).expect("git_init");
        assert!(resolve_git_toplevel(&root).is_some());

        // Configure local git identity for commits inside tempdir
        run_git_text(&root, &["config", "user.name", "Buz Test"]).unwrap();
        run_git_text(&root, &["config", "user.email", "test@buz.local"]).unwrap();

        // Untracked file appears in status & diff
        std::fs::write(root.join("hello.txt"), "line1\nline2\n").unwrap();
        let st1 = git_status(&root);
        assert!(st1.is_repo);
        assert!(st1.unstaged.iter().any(|e| e.path == "hello.txt" && e.status == "?"));

        let untracked_diff = git_diff(&root, "hello.txt", false).unwrap();
        assert_eq!(untracked_diff.additions, 2);

        // Stage, check commit-message diff, unstage, then stage_all & commit
        git_stage(&root, &["hello.txt".to_string()]).unwrap();
        let staged_diff = git_diff(&root, "hello.txt", true).unwrap();
        assert_eq!(staged_diff.additions, 2);
        let ai_diff = git_diff_for_commit_message(&root).unwrap();
        assert!(ai_diff.contains("hello.txt"));

        git_unstage(&root, &["hello.txt".to_string()]).unwrap();
        git_stage_all(&root).unwrap();
        git_commit(&root, "feat: initial commit").unwrap();

        // Log & branches reflect the commit
        let log = git_log(&root, 5).unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].subject, "feat: initial commit");

        let branches = git_branches(&root).unwrap();
        assert!(branches.iter().any(|b| b.is_current));

        // Create and switch to a new branch
        git_checkout(&root, "feat/test-branch", true).unwrap();
        let st_branch = git_status(&root);
        assert_eq!(st_branch.branch, "feat/test-branch");

        // Modify tracked file and discard changes
        std::fs::write(root.join("hello.txt"), "modified\n").unwrap();
        git_discard(&root, "hello.txt", false).unwrap();
        let restored = std::fs::read_to_string(root.join("hello.txt"))
            .unwrap()
            .replace("\r\n", "\n");
        assert_eq!(restored, "line1\nline2\n");

        // Discard untracked file removes it
        std::fs::write(root.join("temp.tmp"), "junk").unwrap();
        git_discard(&root, "temp.tmp", true).unwrap();
        assert!(!root.join("temp.tmp").exists());
    }

}
