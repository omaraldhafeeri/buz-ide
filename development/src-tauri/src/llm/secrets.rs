use serde::Serialize;

const SERVICE_NAME: &str = "buz-ide";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    pub configured: bool,
    /// One of `"keychain"`, `"env"`, or `"none"`.
    pub source: String,
    pub env_var: Option<String>,
}

pub fn normalize_provider_id(provider: &str) -> String {
    provider.trim().to_lowercase()
}

pub fn key_account(provider: &str) -> String {
    format!("llm_api_key:{}", normalize_provider_id(provider))
}

pub fn env_var_for_provider(provider: &str) -> &'static str {
    match normalize_provider_id(provider).as_str() {
        "openrouter" => "OPENROUTER_API_KEY",
        "groq" => "GROQ_API_KEY",
        "gemini" => "GEMINI_API_KEY",
        "openai" => "OPENAI_API_KEY",
        "anthropic" => "ANTHROPIC_API_KEY",
        "deepseek" => "DEEPSEEK_API_KEY",
        _ => "BUZ_LLM_API_KEY",
    }
}

/// Stores an API key securely inside the operating system's native keychain
/// (Windows Credential Manager, macOS Keychain, or Linux Secret Service).
pub fn set_provider_api_key(provider: &str, api_key: &str) -> Result<(), String> {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return Err("API key cannot be empty.".into());
    }
    let account = key_account(provider);
    let entry = keyring::Entry::new(SERVICE_NAME, &account)
        .map_err(|e| format!("Failed to initialize OS keychain entry: {e}"))?;
    entry
        .set_password(trimmed)
        .map_err(|e| format!("Failed to store API key in OS keychain: {e}"))
}

/// Deletes a previously stored provider API key from the OS keychain.
pub fn delete_provider_api_key(provider: &str) -> Result<(), String> {
    let account = key_account(provider);
    let entry = keyring::Entry::new(SERVICE_NAME, &account)
        .map_err(|e| format!("Failed to initialize OS keychain entry: {e}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Failed to delete API key from OS keychain: {e}")),
    }
}

fn read_keychain_secret(provider: &str) -> Option<String> {
    let account = key_account(provider);
    let entry = keyring::Entry::new(SERVICE_NAME, &account).ok()?;
    match entry.get_password() {
        Ok(secret) if !secret.trim().is_empty() => Some(secret),
        _ => None,
    }
}

fn read_env_secret(provider: &str) -> Option<(String, &'static str)> {
    let primary_var = env_var_for_provider(provider);
    if let Ok(val) = std::env::var(primary_var) {
        if !val.trim().is_empty() {
            return Some((val, primary_var));
        }
    }
    if primary_var != "BUZ_LLM_API_KEY" {
        if let Ok(val) = std::env::var("BUZ_LLM_API_KEY") {
            if !val.trim().is_empty() {
                return Some((val, "BUZ_LLM_API_KEY"));
            }
        }
    }
    None
}

/// Resolves the active API key for a provider in strict priority order:
/// 1. OS Keychain (`keyring`)
/// 2. Provider environment variable (e.g. `OPENROUTER_API_KEY`) or `BUZ_LLM_API_KEY`
///
/// Never returns keys to the frontend UI.
pub fn resolve_provider_api_key(provider: &str) -> Option<(String, &'static str)> {
    if let Some(secret) = read_keychain_secret(provider) {
        return Some((secret, "keychain"));
    }
    if let Some((secret, _env_name)) = read_env_secret(provider) {
        return Some((secret, "env"));
    }
    None
}

/// Returns only metadata (never the raw secret) for display in Settings UI.
pub fn get_provider_key_status(provider: &str) -> KeyStatus {
    let env_name = env_var_for_provider(provider);
    if read_keychain_secret(provider).is_some() {
        return KeyStatus {
            configured: true,
            source: "keychain".into(),
            env_var: Some(env_name.into()),
        };
    }
    if let Some((_, matched_env)) = read_env_secret(provider) {
        return KeyStatus {
            configured: true,
            source: "env".into(),
            env_var: Some(matched_env.into()),
        };
    }
    KeyStatus {
        configured: false,
        source: "none".into(),
        env_var: Some(env_name.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_expected_env_vars_and_accounts() {
        assert_eq!(env_var_for_provider("openrouter"), "OPENROUTER_API_KEY");
        assert_eq!(env_var_for_provider("Groq"), "GROQ_API_KEY");
        assert_eq!(env_var_for_provider("gemini"), "GEMINI_API_KEY");
        assert_eq!(env_var_for_provider("openai"), "OPENAI_API_KEY");
        assert_eq!(env_var_for_provider("deepseek"), "DEEPSEEK_API_KEY");
        assert_eq!(env_var_for_provider("custom"), "BUZ_LLM_API_KEY");
        assert_eq!(key_account("OpenRouter"), "llm_api_key:openrouter");
    }

    #[test]
    fn rejects_empty_api_key() {
        assert!(set_provider_api_key("openrouter", "   ").is_err());
    }
}
