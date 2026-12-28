use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("Failed to read config file at {path}: {source}")]
    Read {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("Failed to write config file at {path}: {source}")]
    Write {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
    #[error("Invalid JSON in config file: {0}")]
    Parse(#[from] serde_json::Error),
    #[error("Config validation failed: {0}")]
    Validation(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppConfig {
    pub llm: LlmConfig,
    pub timers: TimersConfig,
    pub editor: EditorConfig,
    pub terminal: TerminalConfig,
    pub run: RunConfig,
    pub workspace: WorkspaceConfig,
    #[serde(default)]
    pub extensions: ExtensionsConfig,
}

pub const DEFAULT_EXTENSIONS_REGISTRY_URL: &str =
    "https://raw.githubusercontent.com/omaraldhafeeri/buz-extensions/main/index.json";

fn default_registry_url() -> String {
    DEFAULT_EXTENSIONS_REGISTRY_URL.into()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ExtensionsConfig {
    #[serde(default = "default_registry_url")]
    pub registry_url: String,
    #[serde(default = "default_true")]
    pub auto_add_user_path: bool,
    #[serde(default = "default_trusted_hosts")]
    pub trusted_hosts: Vec<String>,
}

fn default_true() -> bool {
    true
}

fn default_tab_size() -> u8 {
    2
}

fn default_code_font_family() -> String {
    "JetBrains Mono".into()
}

fn default_ui_font_family() -> String {
    "default".into()
}

fn default_ui_scale() -> String {
    "default".into()
}

fn default_ui_zoom() -> f64 {
    1.0
}

fn default_trusted_hosts() -> Vec<String> {
    vec![
        "go.dev".into(),
        "github.com".into(),
        "raw.githubusercontent.com".into(),
        "objects.githubusercontent.com".into(),
        "release-assets.githubusercontent.com".into(),
        "static.rust-lang.org".into(),
        "adoptium.net".into(),
        "api.adoptium.net".into(),
        "llvm.org".into(),
        "nodejs.org".into(),
    ]
}

impl Default for ExtensionsConfig {
    fn default() -> Self {
        Self {
            registry_url: default_registry_url(),
            auto_add_user_path: true,
            trusted_hosts: default_trusted_hosts(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedLlmProvider {
    pub id: String,
    pub preset: String,
    pub name: String,
    pub kind: String,
    pub base_url: String,
    #[serde(default)]
    pub has_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LlmConfig {
    pub provider: String,
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default, skip_serializing)]
    pub api_key: String,
    #[serde(default = "default_temperature")]
    pub temperature: f32,
    #[serde(default)]
    pub active_provider_id: String,
    #[serde(default)]
    pub providers: Vec<SavedLlmProvider>,
}

fn default_temperature() -> f32 {
    0.3
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TimersConfig {
    pub auto_sync_idle_minutes: f64,
    pub stuck_split_idle_minutes: f64,
    pub max_sub_splits_per_task: u8,
    pub require_window_focus: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EditorConfig {
    pub auto_save_background: bool,
    pub auto_save_interval_minutes: f64,
    pub todo_titles_language: String,
    pub chat_language: String,
    pub font_size: u8,
    #[serde(default = "default_true")]
    pub word_wrap: bool,
    #[serde(default = "default_tab_size")]
    pub tab_size: u8,
    #[serde(default = "default_true")]
    pub show_line_numbers: bool,
    #[serde(default = "default_code_font_family")]
    pub font_family: String,
    #[serde(default = "default_ui_font_family")]
    pub ui_font_family: String,
    #[serde(default = "default_ui_scale")]
    pub ui_scale: String,
    #[serde(default = "default_ui_zoom")]
    pub ui_zoom: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct TerminalConfig {
    pub position: String,
    pub shell: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RunConfig {
    pub default_mode: String,
    #[serde(default)]
    pub project_command: String,
    #[serde(default)]
    pub file_commands: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WorkspaceConfig {
    pub respect_gitignore: bool,
    #[serde(default)]
    pub ignore_patterns: Vec<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        let mut file_commands = HashMap::new();
        file_commands.insert(".py".into(), "python \"${file}\"".into());
        file_commands.insert(".go".into(), "go run \"${file}\"".into());
        file_commands.insert(".js".into(), "node \"${file}\"".into());
        file_commands.insert(
            ".c".into(),
            "gcc \"${file}\" -o \"${fileDir}/${fileNameNoExt}\" && \"${fileDir}/${fileNameNoExt}\""
                .into(),
        );
        file_commands.insert(
            ".cpp".into(),
            "g++ \"${file}\" -o \"${fileDir}/${fileNameNoExt}\" && \"${fileDir}/${fileNameNoExt}\""
                .into(),
        );
        file_commands.insert(
            ".java".into(),
            "javac \"${file}\" && java -cp \"${fileDir}\" \"${fileNameNoExt}\"".into(),
        );
        file_commands.insert(
            ".rs".into(),
            "rustc \"${file}\" -o \"${fileDir}/${fileNameNoExt}\" && \"${fileDir}/${fileNameNoExt}\""
                .into(),
        );

        Self {
            llm: LlmConfig {
                provider: "ollama".into(),
                base_url: "http://localhost:11434".into(),
                model: String::new(),
                api_key: String::new(),
                temperature: 0.3,
                active_provider_id: String::new(),
                providers: Vec::new(),
            },
            timers: TimersConfig {
                auto_sync_idle_minutes: 5.0,
                stuck_split_idle_minutes: 30.0,
                max_sub_splits_per_task: 2,
                require_window_focus: true,
            },
            editor: EditorConfig {
                auto_save_background: true,
                auto_save_interval_minutes: 1.0,
                todo_titles_language: "en".into(),
                chat_language: "auto".into(),
                font_size: 14,
                word_wrap: true,
                tab_size: 2,
                show_line_numbers: true,
                font_family: default_code_font_family(),
                ui_font_family: default_ui_font_family(),
                ui_scale: default_ui_scale(),
                ui_zoom: default_ui_zoom(),
            },
            terminal: TerminalConfig {
                position: "bottom".into(),
                shell: "auto".into(),
            },
            run: RunConfig {
                default_mode: "file".into(),
                project_command: String::new(),
                file_commands,
            },
            workspace: WorkspaceConfig {
                respect_gitignore: true,
                ignore_patterns: vec![
                    "node_modules".into(),
                    "target".into(),
                    "dist".into(),
                    "build".into(),
                    ".git".into(),
                    "__pycache__".into(),
                ],
            },
            extensions: ExtensionsConfig::default(),
        }
    }
}

impl AppConfig {
    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.llm.provider.trim().is_empty() {
            return Err(ConfigError::Validation("llm.provider cannot be empty".into()));
        }
        if self.llm.base_url.trim().is_empty() {
            return Err(ConfigError::Validation("llm.base_url cannot be empty".into()));
        }
        // llm.model may be empty before the user adds a provider and picks a model
        if !(0.0..=2.0).contains(&self.llm.temperature) {
            return Err(ConfigError::Validation(
                "llm.temperature must be between 0.0 and 2.0".into(),
            ));
        }
        if self.timers.auto_sync_idle_minutes <= 0.0 {
            return Err(ConfigError::Validation(
                "timers.auto_sync_idle_minutes must be > 0".into(),
            ));
        }
        if self.timers.stuck_split_idle_minutes <= 0.0 {
            return Err(ConfigError::Validation(
                "timers.stuck_split_idle_minutes must be > 0".into(),
            ));
        }
        if self.timers.max_sub_splits_per_task == 0 {
            return Err(ConfigError::Validation(
                "timers.max_sub_splits_per_task must be >= 1".into(),
            ));
        }
        if self.editor.auto_save_interval_minutes <= 0.0 {
            return Err(ConfigError::Validation(
                "editor.auto_save_interval_minutes must be > 0".into(),
            ));
        }
        if !(0.8..=1.5).contains(&self.editor.ui_zoom) {
            return Err(ConfigError::Validation(
                "editor.ui_zoom must be between 0.8 and 1.5".into(),
            ));
        }
        if !(8..=32).contains(&self.editor.font_size) {
            return Err(ConfigError::Validation(
                "editor.font_size must be between 8 and 32".into(),
            ));
        }
        if !(2..=8).contains(&self.editor.tab_size) {
            return Err(ConfigError::Validation(
                "editor.tab_size must be between 2 and 8".into(),
            ));
        }
        if !matches!(self.terminal.position.as_str(), "bottom" | "right" | "left") {
            return Err(ConfigError::Validation(
                "terminal.position must be 'bottom', 'right', or 'left'".into(),
            ));
        }
        if !matches!(self.run.default_mode.as_str(), "file" | "project") {
            return Err(ConfigError::Validation(
                "run.default_mode must be 'file' or 'project'".into(),
            ));
        }
        Ok(())
    }
}

/// Loads `config.json` from `base_dir`. If it does not exist, seeds it from
/// `config.example.json` (if present) or writes `AppConfig::default()`.
pub fn load_or_init_config(base_dir: &Path) -> Result<(AppConfig, PathBuf), ConfigError> {
    let config_path = base_dir.join("config.json");
    let example_path = base_dir.join("config.example.json");

    if !config_path.exists() {
        if example_path.exists() {
            let content = fs::read_to_string(&example_path).map_err(|source| ConfigError::Read {
                path: example_path.clone(),
                source,
            })?;
            fs::write(&config_path, content).map_err(|source| ConfigError::Write {
                path: config_path.clone(),
                source,
            })?;
        } else {
            let default_cfg = AppConfig::default();
            let serialized = serde_json::to_string_pretty(&default_cfg)?;
            fs::write(&config_path, serialized).map_err(|source| ConfigError::Write {
                path: config_path.clone(),
                source,
            })?;
        }
    }

    let raw = fs::read_to_string(&config_path).map_err(|source| ConfigError::Read {
        path: config_path.clone(),
        source,
    })?;
    let mut cfg: AppConfig = serde_json::from_str(&raw)?;
    if cfg.extensions.registry_url.trim().is_empty() {
        cfg.extensions.registry_url = default_registry_url();
    }
    cfg.validate()?;
    Ok((cfg, config_path))
}

/// Validates and atomically persists `config.json` inside `base_dir`.
pub fn save_config_to_dir(base_dir: &Path, cfg: &AppConfig) -> Result<PathBuf, ConfigError> {
    cfg.validate()?;
    fs::create_dir_all(base_dir).map_err(|source| ConfigError::Write {
        path: base_dir.to_path_buf(),
        source,
    })?;

    let config_path = base_dir.join("config.json");
    let tmp_path = base_dir.join("config.json.tmp");
    let serialized = serde_json::to_string_pretty(cfg)?;

    fs::write(&tmp_path, serialized).map_err(|source| ConfigError::Write {
        path: tmp_path.clone(),
        source,
    })?;

    // Windows rename fails if destination exists on older filesystems unless replaced;
    // handle cleanly with remove + rename fallback.
    if fs::rename(&tmp_path, &config_path).is_err() {
        if config_path.exists() {
            let _ = fs::remove_file(&config_path);
        }
        fs::rename(&tmp_path, &config_path).map_err(|source| ConfigError::Write {
            path: config_path.clone(),
            source,
        })?;
    }

    Ok(config_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_real_config_example_file() {
        let example_path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("parent dir")
            .join("config.example.json");
        let raw = fs::read_to_string(&example_path).expect("config.example.json should exist");
        let cfg: AppConfig = serde_json::from_str(&raw).expect("valid JSON");
        cfg.validate().expect("example config must pass validation");
        assert_eq!(cfg.llm.provider, "ollama");
        assert_eq!(cfg.timers.auto_sync_idle_minutes, 5.0);
        assert_eq!(cfg.timers.stuck_split_idle_minutes, 30.0);
        assert_eq!(cfg.terminal.position, "bottom");
        assert_eq!(cfg.run.default_mode, "file");
        assert!(cfg.workspace.respect_gitignore);
        assert!(cfg.extensions.auto_add_user_path);
        assert!(cfg.extensions.trusted_hosts.contains(&"go.dev".to_string()));
        assert!(cfg.editor.word_wrap);
        assert_eq!(cfg.editor.tab_size, 2);
        assert!(cfg.editor.show_line_numbers);
    }

    #[test]
    fn seeds_config_json_from_example_when_missing() {
        let dir = tempdir().unwrap();
        let mut example_cfg = AppConfig::default();
        example_cfg.llm.model = "qwen2.5-coder:7b".to_string();
        let example_json = serde_json::to_string_pretty(&example_cfg).unwrap();
        fs::write(dir.path().join("config.example.json"), example_json).unwrap();

        let (cfg, path) = load_or_init_config(dir.path()).expect("should seed config.json");
        assert!(path.exists());
        assert_eq!(cfg.llm.model, "qwen2.5-coder:7b");
    }

    #[test]
    fn creates_default_config_when_neither_file_exists() {
        let dir = tempdir().unwrap();
        let (cfg, path) = load_or_init_config(dir.path()).expect("should create default config");
        assert!(path.exists());
        assert_eq!(cfg, AppConfig::default());
    }

    #[test]
    fn saves_and_reloads_config_roundtrip() {
        let dir = tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.editor.font_size = 16;
        cfg.editor.word_wrap = false;
        cfg.editor.tab_size = 4;
        cfg.editor.show_line_numbers = false;
        cfg.llm.model = "llama3.1:8b".into();
        cfg.llm.temperature = 0.5;

        let saved_path = save_config_to_dir(dir.path(), &cfg).expect("save should succeed");
        assert!(saved_path.exists());

        let (reloaded, _) = load_or_init_config(dir.path()).expect("reload should succeed");
        assert_eq!(reloaded, cfg);
    }

    #[test]
    fn rejects_invalid_config_and_preserves_existing_file() {
        let dir = tempdir().unwrap();
        let valid = AppConfig::default();
        save_config_to_dir(dir.path(), &valid).unwrap();

        let mut invalid = valid.clone();
        invalid.editor.tab_size = 1;
        assert!(save_config_to_dir(dir.path(), &invalid).is_err());

        let (reloaded, _) = load_or_init_config(dir.path()).unwrap();
        assert_eq!(reloaded.editor.tab_size, 2);
    }

    #[test]
    fn rejects_invalid_terminal_position_and_timers() {
        let mut cfg = AppConfig::default();
        cfg.terminal.position = "top".into();
        assert!(cfg.validate().is_err());

        let mut cfg2 = AppConfig::default();
        cfg2.timers.auto_sync_idle_minutes = 0.0;
        assert!(cfg2.validate().is_err());

        let mut cfg3 = AppConfig::default();
        cfg3.run.default_mode = "invalid".into();
        assert!(cfg3.validate().is_err());

        let mut cfg4 = AppConfig::default();
        cfg4.editor.font_size = 5;
        assert!(cfg4.validate().is_err());
    }
}
