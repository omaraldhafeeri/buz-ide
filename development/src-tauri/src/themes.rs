use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

pub const DEFAULT_THEME_ID: &str = "buz-dark-zinc";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ThemePersistenceState {
    pub active_theme_id: String,
    #[serde(default)]
    pub custom_themes: BTreeMap<String, Value>,
}

impl Default for ThemePersistenceState {
    fn default() -> Self {
        Self {
            active_theme_id: DEFAULT_THEME_ID.to_string(),
            custom_themes: BTreeMap::new(),
        }
    }
}

pub fn default_themes_path() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not resolve home directory".to_string())?;
    Ok(home.join(".buz-ide").join("themes.json"))
}

pub fn validate_theme_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 {
        return Err("Theme ID must be between 1 and 64 characters.".to_string());
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err("Theme ID cannot contain path traversal characters.".to_string());
    }
    let bytes = id.as_bytes();
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return Err("Theme ID must start with a lowercase letter or digit.".to_string());
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
    {
        return Err(
            "Theme ID may only contain lowercase letters, digits, hyphens, and underscores."
                .to_string(),
        );
    }
    Ok(())
}

pub fn load_theme_state_from(path: &Path) -> Result<ThemePersistenceState, String> {
    if !path.exists() {
        return Ok(ThemePersistenceState::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read themes state file: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(ThemePersistenceState::default());
    }
    serde_json::from_str::<ThemePersistenceState>(&raw)
        .map_err(|e| format!("Failed to parse themes.json: {e}"))
}

pub fn write_theme_state_atomic(
    path: &Path,
    state: &ThemePersistenceState,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create themes directory: {e}"))?;
    }
    let serialized = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize theme state: {e}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, serialized)
        .map_err(|e| format!("Failed to write temporary themes file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        // Windows fallback when destination exists
        if path.exists() {
            let _ = fs::remove_file(path);
            fs::rename(&tmp_path, path).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Failed to replace themes.json: {e} (initial: {rename_err})")
            })?;
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed to move temporary themes file: {rename_err}"));
        }
    }
    Ok(())
}

pub fn load_theme_state() -> Result<ThemePersistenceState, String> {
    let path = default_themes_path()?;
    load_theme_state_from(&path)
}

pub fn set_active_theme(theme_id: &str) -> Result<ThemePersistenceState, String> {
    validate_theme_id(theme_id)?;
    let path = default_themes_path()?;
    let mut state = load_theme_state_from(&path).unwrap_or_default();
    state.active_theme_id = theme_id.to_string();
    write_theme_state_atomic(&path, &state)?;
    Ok(state)
}

pub fn save_custom_theme(
    theme_id: &str,
    manifest: Value,
    activate: bool,
) -> Result<ThemePersistenceState, String> {
    validate_theme_id(theme_id)?;
    if !manifest.is_object() {
        return Err("Theme manifest must be a JSON object.".to_string());
    }
    let path = default_themes_path()?;
    let mut state = load_theme_state_from(&path).unwrap_or_default();
    state.custom_themes.insert(theme_id.to_string(), manifest);
    if activate {
        state.active_theme_id = theme_id.to_string();
    }
    write_theme_state_atomic(&path, &state)?;
    Ok(state)
}

pub fn delete_custom_theme(theme_id: &str) -> Result<ThemePersistenceState, String> {
    validate_theme_id(theme_id)?;
    let path = default_themes_path()?;
    let mut state = load_theme_state_from(&path).unwrap_or_default();
    state.custom_themes.remove(theme_id);
    if state.active_theme_id == theme_id {
        state.active_theme_id = DEFAULT_THEME_ID.to_string();
    }
    write_theme_state_atomic(&path, &state)?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn validates_theme_ids_strictly() {
        assert!(validate_theme_id("buz-dark-zinc").is_ok());
        assert!(validate_theme_id("0_custom-theme").is_ok());
        assert!(validate_theme_id("").is_err());
        assert!(validate_theme_id(&"a".repeat(65)).is_err());
        assert!(validate_theme_id("../escape").is_err());
        assert!(validate_theme_id("a/b").is_err());
        assert!(validate_theme_id("a\\b").is_err());
        assert!(validate_theme_id("Uppercase").is_err());
        assert!(validate_theme_id("-leading-dash").is_err());
        assert!(validate_theme_id("bad space").is_err());
    }

    #[test]
    fn loads_default_when_missing_or_empty_and_errors_on_corrupt_json() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("themes.json");

        let missing = load_theme_state_from(&path).unwrap();
        assert_eq!(missing.active_theme_id, DEFAULT_THEME_ID);
        assert!(missing.custom_themes.is_empty());

        fs::write(&path, "   \n  ").unwrap();
        let empty = load_theme_state_from(&path).unwrap();
        assert_eq!(empty.active_theme_id, DEFAULT_THEME_ID);

        fs::write(&path, "{not-valid-json").unwrap();
        assert!(load_theme_state_from(&path).is_err());
    }

    #[test]
    fn writes_and_overwrites_theme_state_atomically() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("nested").join("themes.json");

        let mut state = ThemePersistenceState {
            active_theme_id: "midnight-ocean".to_string(),
            ..Default::default()
        };
        state
            .custom_themes
            .insert("midnight-ocean".to_string(), json!({ "name": "Midnight Ocean" }));

        write_theme_state_atomic(&path, &state).unwrap();
        assert!(path.exists());
        assert!(!path.with_extension("json.tmp").exists());

        let loaded = load_theme_state_from(&path).unwrap();
        assert_eq!(loaded, state);

        // Overwrite existing file cleanly
        state.active_theme_id = DEFAULT_THEME_ID.to_string();
        state.custom_themes.remove("midnight-ocean");
        write_theme_state_atomic(&path, &state).unwrap();
        assert_eq!(load_theme_state_from(&path).unwrap(), state);
    }
}
