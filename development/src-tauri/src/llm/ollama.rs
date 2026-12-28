use crate::config::LlmConfig;
use crate::llm::{ChatMessage, LlmError, LlmProvider, LlmUsage};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Serialize)]
struct OllamaChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    stream: bool,
    options: OllamaOptions,
}

#[derive(Debug, Serialize)]
struct OllamaOptions {
    temperature: f32,
}

#[derive(Debug, Deserialize)]
struct OllamaStreamChunk {
    #[serde(default)]
    message: Option<OllamaChunkMessage>,
    #[serde(default)]
    done: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    prompt_eval_count: Option<u32>,
    #[serde(default)]
    eval_count: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct OllamaChunkMessage {
    #[serde(default)]
    content: String,
}

#[derive(Debug, Deserialize)]
struct OllamaTagsResponse {
    #[serde(default)]
    models: Vec<OllamaModelInfo>,
}

#[derive(Debug, Deserialize)]
struct OllamaModelInfo {
    name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OllamaParsedLine {
    pub delta: String,
    pub done: bool,
    pub usage: Option<LlmUsage>,
}

pub struct OllamaProvider {
    client: Client,
}

/// Extracts the ACTUAL active `context_length` loaded in VRAM/RAM from Ollama's `/api/ps` JSON.
pub fn extract_ollama_ps_context_length(ps_json: &Value, target_model: &str) -> Option<u32> {
    let target = target_model.trim().to_ascii_lowercase();
    if target.is_empty() {
        return None;
    }
    let models = ps_json.get("models")?.as_array()?;
    let target_base = target.split(':').next().unwrap_or(&target);

    let mut fallback_match: Option<u32> = None;
    for entry in models {
        let name = entry
            .get("name")
            .or_else(|| entry.get("model"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let ctx = entry
            .get("context_length")
            .and_then(|v| v.as_u64())
            .and_then(|n| u32::try_from(n).ok())
            .filter(|&n| n >= 512);
        if let Some(ctx_val) = ctx {
            if name == target {
                return Some(ctx_val);
            }
            let name_base = name.split(':').next().unwrap_or(&name);
            if name_base == target_base && fallback_match.is_none() {
                fallback_match = Some(ctx_val);
            }
        }
    }
    fallback_match
}

/// Extracts `num_ctx` (from Modelfile `parameters`) or `model_info.<arch>.context_length`
/// from Ollama's `/api/show` JSON response.
pub fn extract_ollama_show_context_length(show_json: &Value) -> Option<u32> {
    // 1. Prefer explicit `num_ctx <N>` in Modelfile parameters block
    if let Some(params) = show_json.get("parameters").and_then(|v| v.as_str()) {
        for line in params.lines() {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 && parts[0].eq_ignore_ascii_case("num_ctx") {
                if let Ok(val) = parts[1].parse::<u32>() {
                    if val >= 512 {
                        return Some(val);
                    }
                }
            }
        }
    }

    // 2. Fallback to architecture context_length in `model_info` (e.g. `qwen2.context_length`)
    if let Some(info) = show_json.get("model_info").and_then(|v| v.as_object()) {
        for (k, v) in info {
            if k.ends_with(".context_length") || k == "context_length" {
                if let Some(val) = v.as_u64().and_then(|n| u32::try_from(n).ok()) {
                    if val >= 512 {
                        return Some(val);
                    }
                }
            }
        }
    }

    None
}

impl OllamaProvider {
    pub fn new() -> Result<Self, LlmError> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .build()
            .map_err(|e| LlmError::Network(e.to_string()))?;
        Ok(Self { client })
    }

    /// Checks whether the configured Ollama server is reachable and lists available model names.
    pub async fn health_check(&self, base_url: &str) -> Result<Vec<String>, LlmError> {
        let endpoint = format!("{}/api/tags", base_url.trim_end_matches('/'));
        let resp = self
            .client
            .get(&endpoint)
            .timeout(Duration::from_secs(3))
            .send()
            .await
            .map_err(|e| LlmError::Network(format!("Cannot reach Ollama at {endpoint}: {e}")))?;

        if !resp.status().is_success() {
            return Err(LlmError::Provider(format!(
                "Ollama returned HTTP {}",
                resp.status()
            )));
        }

        let parsed: OllamaTagsResponse = resp
            .json()
            .await
            .map_err(|e| LlmError::Parse(e.to_string()))?;
        Ok(parsed.models.into_iter().map(|m| m.name).collect())
    }

    /// Probes Ollama's `/api/ps` (true active VRAM-loaded context) then `/api/show` (`num_ctx` /
    /// `model_info.*.context_length`) for the configured model. Best-effort, never fails health check.
    pub async fn fetch_model_context_length(&self, base_url: &str, model: &str) -> Option<u32> {
        let trimmed_model = model.trim();
        if trimmed_model.is_empty() {
            return None;
        }
        let root = base_url.trim_end_matches('/');

        // 1. Check `/api/ps` first — reflects the ACTUAL loaded `context_length` in memory
        if let Ok(resp) = self
            .client
            .get(format!("{root}/api/ps"))
            .timeout(Duration::from_secs(2))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(ps_json) = resp.json::<Value>().await {
                    if let Some(active_ctx) = extract_ollama_ps_context_length(&ps_json, trimmed_model)
                    {
                        return Some(active_ctx);
                    }
                }
            }
        }

        // 2. Fallback to `/api/show` for Modelfile `num_ctx` or trained architecture `context_length`
        if let Ok(resp) = self
            .client
            .post(format!("{root}/api/show"))
            .timeout(Duration::from_secs(2))
            .json(&json!({ "name": trimmed_model }))
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(show_json) = resp.json::<Value>().await {
                    if let Some(show_ctx) = extract_ollama_show_context_length(&show_json) {
                        return Some(show_ctx);
                    }
                }
            }
        }

        None
    }
}

/// Parses a single NDJSON line from Ollama's `/api/chat` stream including exact token usage.
pub fn parse_ollama_ndjson_line_with_usage(
    line: &str,
) -> Result<Option<OllamaParsedLine>, LlmError> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let chunk: OllamaStreamChunk =
        serde_json::from_str(trimmed).map_err(|e| LlmError::Parse(e.to_string()))?;

    if let Some(err_msg) = chunk.error {
        return Err(LlmError::Provider(err_msg));
    }

    let delta = chunk.message.map(|m| m.content).unwrap_or_default();
    let usage = match (chunk.prompt_eval_count, chunk.eval_count) {
        (Some(p), Some(c)) => Some(LlmUsage {
            prompt_tokens: p,
            completion_tokens: c,
            total_tokens: p.saturating_add(c),
            cached_tokens: None,
        }),
        (Some(p), None) => Some(LlmUsage {
            prompt_tokens: p,
            completion_tokens: 0,
            total_tokens: p,
            cached_tokens: None,
        }),
        (None, Some(c)) => Some(LlmUsage {
            prompt_tokens: 0,
            completion_tokens: c,
            total_tokens: c,
            cached_tokens: None,
        }),
        (None, None) => None,
    };

    Ok(Some(OllamaParsedLine {
        delta,
        done: chunk.done,
        usage,
    }))
}

/// Parses a single NDJSON line from Ollama's `/api/chat` stream.
/// Returns `Ok(Some((delta_text, is_done)))`, `Ok(None)` for blank lines, or `Err` on error payload.
pub fn parse_ollama_ndjson_line(line: &str) -> Result<Option<(String, bool)>, LlmError> {
    Ok(parse_ollama_ndjson_line_with_usage(line)?.map(|p| (p.delta, p.done)))
}

impl LlmProvider for OllamaProvider {
    fn stream_chat<'a>(
        &'a self,
        config: &'a LlmConfig,
        messages: &'a [ChatMessage],
        cancel_flag: Arc<AtomicBool>,
        mut on_delta: Box<dyn FnMut(String) + Send + 'a>,
    ) -> std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<Option<LlmUsage>, LlmError>> + Send + 'a>,
    > {
        Box::pin(async move {
            let endpoint = format!("{}/api/chat", config.base_url.trim_end_matches('/'));
            let payload = OllamaChatRequest {
                model: &config.model,
                messages,
                stream: true,
                options: OllamaOptions {
                    temperature: config.temperature,
                },
            };

            let resp = self
                .client
                .post(&endpoint)
                .json(&payload)
                .send()
                .await
                .map_err(|e| {
                    LlmError::Network(format!(
                        "Failed to connect to Ollama at {endpoint}. Make sure Ollama is running. ({e})"
                    ))
                })?;

            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(LlmError::Provider(format!(
                    "Ollama error (HTTP {status}): {body}"
                )));
            }

            let mut stream = resp.bytes_stream();
            let mut line_buffer = String::new();
            let mut last_usage: Option<LlmUsage> = None;

            while let Some(chunk_res) = stream.next().await {
                if cancel_flag.load(Ordering::Relaxed) {
                    return Ok(last_usage);
                }

                let bytes = chunk_res.map_err(|e| LlmError::Network(e.to_string()))?;
                let text = String::from_utf8_lossy(&bytes);
                line_buffer.push_str(&text);

                while let Some(newline_idx) = line_buffer.find('\n') {
                    let line: String = line_buffer.drain(..=newline_idx).collect();
                    if let Some(parsed) = parse_ollama_ndjson_line_with_usage(&line)? {
                        if let Some(u) = parsed.usage {
                            last_usage = Some(u);
                        }
                        if !parsed.delta.is_empty() {
                            on_delta(parsed.delta);
                        }
                        if parsed.done {
                            return Ok(last_usage);
                        }
                    }
                }
            }

            // Flush any trailing line without newline
            if !line_buffer.trim().is_empty() {
                if let Some(parsed) = parse_ollama_ndjson_line_with_usage(&line_buffer)? {
                    if let Some(u) = parsed.usage {
                        last_usage = Some(u);
                    }
                    if !parsed.delta.is_empty() {
                        on_delta(parsed.delta);
                    }
                }
            }

            Ok(last_usage)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_streaming_ndjson_chunks_including_arabic() {
        let line1 = r#"{"model":"qwen2.5-coder:7b","message":{"role":"assistant","content":"مرحباً "},"done":false}"#;
        let line2 = r#"{"model":"qwen2.5-coder:7b","message":{"role":"assistant","content":"عمر!"},"done":false}"#;
        let line3 = r#"{"model":"qwen2.5-coder:7b","message":{"role":"assistant","content":""},"done":true,"prompt_eval_count":1420,"eval_count":85}"#;

        assert_eq!(
            parse_ollama_ndjson_line(line1).unwrap(),
            Some(("مرحباً ".to_string(), false))
        );
        assert_eq!(
            parse_ollama_ndjson_line(line2).unwrap(),
            Some(("عمر!".to_string(), false))
        );
        assert_eq!(
            parse_ollama_ndjson_line(line3).unwrap(),
            Some(("".to_string(), true))
        );
        let parsed3 = parse_ollama_ndjson_line_with_usage(line3).unwrap().unwrap();
        assert_eq!(
            parsed3.usage,
            Some(LlmUsage {
                prompt_tokens: 1420,
                completion_tokens: 85,
                total_tokens: 1505,
                cached_tokens: None,
            })
        );
        assert_eq!(parse_ollama_ndjson_line("   ").unwrap(), None);
    }

    #[test]
    fn extracts_ollama_active_ps_and_show_context_lengths() {
        let ps = json!({
            "models": [
                { "name": "qwen2.5-coder:7b", "context_length": 4096 },
                { "name": "llama3.2:3b", "context_length": 8192 }
            ]
        });
        assert_eq!(
            extract_ollama_ps_context_length(&ps, "qwen2.5-coder:7b"),
            Some(4096)
        );
        assert_eq!(
            extract_ollama_ps_context_length(&ps, "llama3.2"),
            Some(8192)
        );
        assert_eq!(extract_ollama_ps_context_length(&ps, "mistral:7b"), None);

        let show_with_num_ctx = json!({
            "parameters": "temperature 0.2\nnum_ctx 16384\n",
            "model_info": { "qwen2.context_length": 32768 }
        });
        assert_eq!(extract_ollama_show_context_length(&show_with_num_ctx), Some(16384));

        let show_arch_only = json!({
            "parameters": "temperature 0.2",
            "model_info": { "qwen2.context_length": 32768 }
        });
        assert_eq!(extract_ollama_show_context_length(&show_arch_only), Some(32768));
    }

    #[test]
    fn surfaces_ollama_error_payload() {
        let err_line = r#"{"error":"model 'unknown:latest' not found"}"#;
        let res = parse_ollama_ndjson_line(err_line);
        assert!(res.is_err());
        assert!(res.unwrap_err().to_string().contains("not found"));
    }
}
