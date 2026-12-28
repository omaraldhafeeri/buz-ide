use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LaunchTarget {
    pub kind: String, // "folder" | "file"
    pub path: String,
}

#[derive(Default)]
pub struct LaunchTargetState {
    target: Mutex<Option<LaunchTarget>>,
}

impl LaunchTargetState {
    pub fn from_env() -> Self {
        let args: Vec<String> = std::env::args().collect();
        let cwd = std::env::var_os("OWD")
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
        let parsed = resolve_launch_target(&args, &cwd);
        Self {
            target: Mutex::new(parsed),
        }
    }

    pub fn take(&self) -> Option<LaunchTarget> {
        self.target.lock().ok().and_then(|mut guard| guard.take())
    }
}

/// Resolves the first non-flag CLI argument (e.g. `buz .`, `buz ./src`, `buz main.py`)
/// into a canonicalized folder or file target for the frontend workspace.
pub fn resolve_launch_target(args: &[String], cwd: &Path) -> Option<LaunchTarget> {
    let raw_arg = args
        .iter()
        .skip(1)
        .find(|arg| !arg.trim().is_empty() && !arg.starts_with('-'))?;

    let candidate = Path::new(raw_arg);
    let resolved = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        cwd.join(candidate)
    };

    let canonical = std::fs::canonicalize(&resolved).unwrap_or(resolved);
    if !canonical.exists() {
        return None;
    }

    let kind = if canonical.is_dir() {
        "folder".to_string()
    } else {
        "file".to_string()
    };

    Some(LaunchTarget {
        kind,
        path: canonical.to_string_lossy().into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_dot_to_current_folder() {
        let dir = tempfile::tempdir().unwrap();
        let args = vec!["buz".to_string(), ".".to_string()];
        let target = resolve_launch_target(&args, dir.path()).expect("should resolve '.'");
        assert_eq!(target.kind, "folder");
        assert_eq!(
            PathBuf::from(&target.path),
            std::fs::canonicalize(dir.path()).unwrap()
        );
    }

    #[test]
    fn resolves_relative_file_and_skips_macos_psn_flag() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("main.py");
        std::fs::write(&file, "print('hi')\n").unwrap();

        let args = vec![
            "buz-ide".to_string(),
            "-psn_0_12345".to_string(),
            "main.py".to_string(),
        ];
        let target = resolve_launch_target(&args, dir.path()).expect("should resolve file");
        assert_eq!(target.kind, "file");
        assert_eq!(
            PathBuf::from(&target.path),
            std::fs::canonicalize(&file).unwrap()
        );
    }

    #[test]
    fn returns_none_for_missing_path_or_no_args() {
        let dir = tempfile::tempdir().unwrap();
        assert!(resolve_launch_target(&["buz".to_string()], dir.path()).is_none());
        assert!(
            resolve_launch_target(&["buz".to_string(), "does_not_exist.rs".to_string()], dir.path())
                .is_none()
        );
    }
}
