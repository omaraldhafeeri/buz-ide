use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PluginPersistenceState {
    #[serde(default)]
    pub disabled_ids: BTreeSet<String>,
    #[serde(default)]
    pub enabled_optional_ids: BTreeSet<String>,
    #[serde(default)]
    pub custom_plugins: BTreeMap<String, Value>,
}

pub fn default_plugins_path() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not resolve home directory".to_string())?;
    Ok(home.join(".buz-ide").join("plugins.json"))
}

pub fn validate_plugin_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 {
        return Err("Plugin ID must be between 1 and 64 characters.".to_string());
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err("Plugin ID cannot contain path traversal characters.".to_string());
    }
    let bytes = id.as_bytes();
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return Err("Plugin ID must start with a lowercase letter or digit.".to_string());
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-' || *b == b'_')
    {
        return Err(
            "Plugin ID may only contain lowercase letters, digits, hyphens, and underscores."
                .to_string(),
        );
    }
    Ok(())
}

pub fn load_plugin_state_from(path: &Path) -> Result<PluginPersistenceState, String> {
    if !path.exists() {
        return Ok(PluginPersistenceState::default());
    }
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed to read plugins state file: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(PluginPersistenceState::default());
    }
    serde_json::from_str::<PluginPersistenceState>(&raw)
        .map_err(|e| format!("Failed to parse plugins.json: {e}"))
}

pub fn write_plugin_state_atomic(
    path: &Path,
    state: &PluginPersistenceState,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create plugins directory: {e}"))?;
    }
    let serialized = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize plugin state: {e}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, serialized)
        .map_err(|e| format!("Failed to write temporary plugins file: {e}"))?;
    if let Err(rename_err) = fs::rename(&tmp_path, path) {
        if path.exists() {
            let _ = fs::remove_file(path);
            fs::rename(&tmp_path, path).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Failed to replace plugins.json: {e} (initial: {rename_err})")
            })?;
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Failed to move temporary plugins file: {rename_err}"));
        }
    }
    Ok(())
}

pub fn load_plugin_state() -> Result<PluginPersistenceState, String> {
    let path = default_plugins_path()?;
    load_plugin_state_from(&path)
}

pub fn set_plugin_enabled(
    plugin_id: &str,
    enabled: bool,
    is_optional: bool,
) -> Result<PluginPersistenceState, String> {
    validate_plugin_id(plugin_id)?;
    let path = default_plugins_path()?;
    let mut state = load_plugin_state_from(&path).unwrap_or_default();
    if is_optional {
        if enabled {
            state.enabled_optional_ids.insert(plugin_id.to_string());
            state.disabled_ids.remove(plugin_id);
        } else {
            state.enabled_optional_ids.remove(plugin_id);
        }
    } else if enabled {
        state.disabled_ids.remove(plugin_id);
    } else {
        state.disabled_ids.insert(plugin_id.to_string());
    }
    write_plugin_state_atomic(&path, &state)?;
    Ok(state)
}

pub fn save_custom_plugin(
    plugin_id: &str,
    manifest: Value,
) -> Result<PluginPersistenceState, String> {
    validate_plugin_id(plugin_id)?;
    if !manifest.is_object() {
        return Err("Plugin manifest must be a JSON object.".to_string());
    }
    let path = default_plugins_path()?;
    let mut state = load_plugin_state_from(&path).unwrap_or_default();
    state.custom_plugins.insert(plugin_id.to_string(), manifest);
    state.disabled_ids.remove(plugin_id);
    write_plugin_state_atomic(&path, &state)?;
    Ok(state)
}

pub fn delete_custom_plugin(plugin_id: &str) -> Result<PluginPersistenceState, String> {
    validate_plugin_id(plugin_id)?;
    let path = default_plugins_path()?;
    let mut state = load_plugin_state_from(&path).unwrap_or_default();
    state.custom_plugins.remove(plugin_id);
    state.disabled_ids.remove(plugin_id);
    write_plugin_state_atomic(&path, &state)?;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn validates_plugin_ids_strictly() {
        assert!(validate_plugin_id("git-lens_2").is_ok());
        assert!(validate_plugin_id("1plugin").is_ok());
        assert!(validate_plugin_id("").is_err());
        assert!(validate_plugin_id(&"p".repeat(65)).is_err());
        assert!(validate_plugin_id("../evil").is_err());
        assert!(validate_plugin_id("dir/plugin").is_err());
        assert!(validate_plugin_id("dir\\plugin").is_err());
        assert!(validate_plugin_id("BadCase").is_err());
        assert!(validate_plugin_id("_leading").is_err());
        assert!(validate_plugin_id("has.dot").is_err());
    }

    #[test]
    fn loads_default_when_missing_or_empty_and_rejects_corrupt_json() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("plugins.json");

        let missing = load_plugin_state_from(&path).unwrap();
        assert_eq!(missing, PluginPersistenceState::default());

        fs::write(&path, "  \t\n ").unwrap();
        let empty = load_plugin_state_from(&path).unwrap();
        assert_eq!(empty, PluginPersistenceState::default());

        fs::write(&path, "{broken").unwrap();
        assert!(load_plugin_state_from(&path).is_err());
    }

    #[test]
    fn writes_and_reloads_plugin_state_atomically() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("sub").join("plugins.json");

        let mut state = PluginPersistenceState::default();
        state.disabled_ids.insert("builtin-demo".to_string());
        state.enabled_optional_ids.insert("opt-helper".to_string());
        state
            .custom_plugins
            .insert("my-plugin".to_string(), json!({ "id": "my-plugin", "version": "1.0.0" }));

        write_plugin_state_atomic(&path, &state).unwrap();
        assert!(path.exists());
        assert!(!path.with_extension("json.tmp").exists());
        assert_eq!(load_plugin_state_from(&path).unwrap(), state);

        // Overwrite existing file cleanly
        state.disabled_ids.clear();
        write_plugin_state_atomic(&path, &state).unwrap();
        assert_eq!(load_plugin_state_from(&path).unwrap(), state);
    }
}
