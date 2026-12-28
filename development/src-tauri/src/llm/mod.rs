pub mod ollama;
pub mod openai_compat;
pub mod prompts;
pub mod secrets;

use crate::config::LlmConfig;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum LlmError {
    #[error("Network error: {0}")]
    Network(String),
    #[error("Provider error: {0}")]
    Provider(String),
    #[error("Failed to parse LLM response: {0}")]
    Parse(String),
    #[error("Unsupported LLM provider: {0}")]
    UnsupportedProvider(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LlmUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub total_tokens: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cached_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatContextPayload {
    pub file_path: Option<String>,
    pub file_name: String,
    #[serde(default)]
    pub language: String,
    pub line: Option<usize>,
    pub col: Option<usize>,
    pub selected_text: Option<String>,
    pub surrounding_code: Option<String>,
    #[serde(default)]
    pub extra_files: Vec<String>,
    #[serde(default)]
    pub active_todos: Option<String>,
    #[serde(default)]
    pub terminal_output: Option<String>,
    #[serde(default)]
    pub repo_map_context: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmChunkEvent {
    pub request_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
    pub context_files: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<LlmUsage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmHealthResponse {
    pub reachable: bool,
    pub provider: String,
    pub model: String,
    pub available_models: Vec<String>,
    #[serde(default)]
    pub model_context_lengths: HashMap<String, u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_context_length: Option<u32>,
    pub error: Option<String>,
}

pub trait LlmProvider: Send + Sync {
    fn stream_chat<'a>(
        &'a self,
        config: &'a LlmConfig,
        messages: &'a [ChatMessage],
        cancel_flag: Arc<AtomicBool>,
        on_delta: Box<dyn FnMut(String) + Send + 'a>,
    ) -> Pin<Box<dyn Future<Output = Result<Option<LlmUsage>, LlmError>> + Send + 'a>>;
}

#[derive(Default)]
pub struct LlmState {
    active_requests: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl LlmState {
    pub fn register(&self, request_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.active_requests.lock() {
            guard.insert(request_id.to_string(), Arc::clone(&flag));
        }
        flag
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Ok(guard) = self.active_requests.lock() {
            if let Some(flag) = guard.get(request_id) {
                flag.store(true, Ordering::Relaxed);
                return true;
            }
        }
        false
    }

    pub fn finish(&self, request_id: &str) {
        if let Ok(mut guard) = self.active_requests.lock() {
            guard.remove(request_id);
        }
    }
}

pub fn is_openai_compat_provider(provider_name: &str) -> bool {
    matches!(
        provider_name.trim().to_lowercase().as_str(),
        "openrouter" | "groq" | "gemini" | "openai" | "anthropic" | "deepseek" | "custom"
    )
}

pub fn create_provider(provider_name: &str) -> Result<Box<dyn LlmProvider>, LlmError> {
    let normalized = provider_name.trim().to_lowercase();
    match normalized.as_str() {
        "ollama" => Ok(Box::new(ollama::OllamaProvider::new()?)),
        other if is_openai_compat_provider(other) => {
            Ok(Box::new(openai_compat::OpenAiCompatProvider::new()?))
        }
        other => Err(LlmError::UnsupportedProvider(other.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn llm_state_registers_cancels_and_finishes_requests() {
        let state = LlmState::default();
        let flag = state.register("req-42");
        assert!(!flag.load(Ordering::Relaxed));

        assert!(!state.cancel("nonexistent"));
        assert!(state.cancel("req-42"));
        assert!(flag.load(Ordering::Relaxed));

        state.finish("req-42");
        assert!(!state.cancel("req-42"));
    }

    #[test]
    fn identifies_openai_compat_and_creates_supported_providers() {
        for name in ["openrouter", "Groq", " GEMINI ", "openai", "anthropic", "deepseek", "custom"] {
            assert!(is_openai_compat_provider(name), "expected {name} to be openai-compat");
        }
        assert!(!is_openai_compat_provider("ollama"));
        assert!(!is_openai_compat_provider("unknown-ai"));

        assert!(create_provider("ollama").is_ok());
        assert!(create_provider("OpenRouter").is_ok());
        match create_provider("nonexistent") {
            Err(LlmError::UnsupportedProvider(p)) => assert_eq!(p, "nonexistent"),
            Ok(_) => panic!("expected UnsupportedProvider error"),
            Err(other) => panic!("unexpected error variant: {other}"),
        }
    }

    #[test]
    fn deserializes_chat_context_payload_with_defaults() {
        let json = r#"{"filePath":"src/main.rs","fileName":"main.rs"}"#;
        let parsed: ChatContextPayload = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.file_path.as_deref(), Some("src/main.rs"));
        assert_eq!(parsed.file_name, "main.rs");
        assert_eq!(parsed.language, "");
        assert!(parsed.extra_files.is_empty());
        assert!(parsed.active_todos.is_none());
    }

    #[test]
    fn serializes_llm_usage_camel_case_and_omits_absent_cached_tokens() {
        let u = LlmUsage {
            prompt_tokens: 1200,
            completion_tokens: 340,
            total_tokens: 1540,
            cached_tokens: None,
        };
        let s = serde_json::to_string(&u).unwrap();
        assert!(s.contains("\"promptTokens\":1200"));
        assert!(s.contains("\"completionTokens\":340"));
        assert!(s.contains("\"totalTokens\":1540"));
        assert!(!s.contains("cachedTokens"));

        let u_cached = LlmUsage {
            cached_tokens: Some(800),
            ..u
        };
        let s2 = serde_json::to_string(&u_cached).unwrap();
        assert!(s2.contains("\"cachedTokens\":800"));
    }
}
