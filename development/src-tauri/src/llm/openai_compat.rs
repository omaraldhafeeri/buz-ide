use crate::config::LlmConfig;
use crate::llm::{ChatMessage, LlmError, LlmProvider, LlmUsage};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[derive(Debug, Serialize)]
struct OpenAiStreamOptions {
    include_usage: bool,
}

#[derive(Debug, Serialize)]
struct OpenAiChatRequest<'a> {
    model: &'a str,
    messages: &'a [ChatMessage],
    temperature: f32,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_tokens: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stream_options: Option<OpenAiStreamOptions>,
}

#[derive(Debug, Deserialize)]
struct OpenAiPromptTokensDetails {
    #[serde(default)]
    cached_tokens: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct OpenAiUsage {
    #[serde(default)]
    prompt_tokens: Option<u32>,
    #[serde(default)]
    completion_tokens: Option<u32>,
    #[serde(default)]
    total_tokens: Option<u32>,
    #[serde(default)]
    prompt_tokens_details: Option<OpenAiPromptTokensDetails>,
}

#[derive(Debug, Deserialize)]
struct OpenAiStreamChunk {
    #[serde(default)]
    choices: Vec<OpenAiChoice>,
    #[serde(default)]
    usage: Option<OpenAiUsage>,
    #[serde(default)]
    error: Option<OpenAiErrorBody>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    #[serde(default)]
    delta: Option<OpenAiDelta>,
    #[serde(default)]
    finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OpenAiDelta {
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
struct OpenAiErrorBody {
    #[serde(default)]
    message: String,
}

#[derive(Debug, Deserialize)]
struct OpenAiModelsResponse {
    #[serde(default)]
    data: Vec<OpenAiModelInfo>,
}

#[derive(Debug, Deserialize)]
struct OpenAiModelInfo {
    id: String,
    #[serde(default)]
    context_length: Option<u32>,
    #[serde(default)]
    max_context_length: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenAiParsedLine {
    pub delta: String,
    pub is_done_marker: bool,
    pub finish_reason_seen: bool,
    pub usage: Option<LlmUsage>,
}

fn is_gemini_endpoint(provider: &str, base_url: &str) -> bool {
    provider.trim().eq_ignore_ascii_case("gemini")
        || base_url
            .to_ascii_lowercase()
            .contains("generativelanguage.googleapis.com")
}

/// Normalizes a model ID for wire transmission.
/// Google Gemini's OpenAI-compatible `/v1beta/openai/models` returns `models/...`
/// which causes HTTP 400 on `/chat/completions` unless stripped.
/// OpenRouter / Groq vendor prefixes (e.g. `anthropic/...`, `meta-llama/...`) are preserved verbatim.
pub fn normalize_model_for_wire(provider: &str, base_url: &str, model: &str) -> String {
    let trimmed = model.trim();
    if is_gemini_endpoint(provider, base_url) {
        if let Some(stripped) = trimmed.strip_prefix("models/") {
            return stripped.to_string();
        }
    }
    trimmed.to_string()
}

pub struct OpenAiCompatProvider {
    client: Client,
}

impl OpenAiCompatProvider {
    pub fn new() -> Result<Self, LlmError> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| LlmError::Network(e.to_string()))?;
        Ok(Self { client })
    }

    fn apply_headers(
        req: reqwest::RequestBuilder,
        provider: &str,
        base_url: &str,
        api_key: &str,
    ) -> reqwest::RequestBuilder {
        let mut builder = req;
        let trimmed_key = api_key.trim();
        if !trimmed_key.is_empty() {
            builder = builder.bearer_auth(trimmed_key);
        }
        if provider.trim().eq_ignore_ascii_case("openrouter") {
            builder = builder
                .header("HTTP-Referer", "https://buz.omaraldhafeeri.workers.dev")
                .header("X-Title", "Buz IDE");
        }
        if provider.trim().eq_ignore_ascii_case("anthropic")
            || base_url.to_ascii_lowercase().contains("api.anthropic.com")
        {
            builder = builder.header("anthropic-version", "2023-06-01");
            if !trimmed_key.is_empty() {
                builder = builder.header("x-api-key", trimmed_key);
            }
        }
        builder
    }

    /// Probes `{base_url}/models` and returns both sorted model IDs and any provider-reported
    /// `context_length` metadata (e.g. OpenRouter, vLLM, LM Studio).
    pub async fn health_check_with_metadata(
        &self,
        provider: &str,
        base_url: &str,
        api_key: &str,
    ) -> Result<(Vec<String>, HashMap<String, u32>), LlmError> {
        let endpoint = format!("{}/models", base_url.trim_end_matches('/'));
        let req = Self::apply_headers(self.client.get(&endpoint), provider, base_url, api_key)
            .timeout(Duration::from_secs(8));

        let resp = req.send().await.map_err(|e| {
            LlmError::Network(format!("Cannot reach {provider} at {endpoint}: {e}"))
        })?;

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(LlmError::Provider(format!(
                "{provider} returned HTTP {status}: {}",
                body.chars().take(240).collect::<String>()
            )));
        }

        let parsed: OpenAiModelsResponse = resp
            .json()
            .await
            .map_err(|e| LlmError::Parse(e.to_string()))?;

        let mut context_lengths = HashMap::new();
        let mut ids: Vec<String> = Vec::with_capacity(parsed.data.len());
        for m in parsed.data {
            let norm_id = normalize_model_for_wire(provider, base_url, &m.id);
            if let Some(ctx) = m.context_length.or(m.max_context_length).filter(|&n| n >= 512) {
                context_lengths.insert(norm_id.clone(), ctx);
            }
            ids.push(norm_id);
        }
        ids.sort();
        ids.dedup();
        Ok((ids, context_lengths))
    }

    /// Probes `{base_url}/models` to verify authentication and list available model IDs.
    pub async fn health_check(
        &self,
        provider: &str,
        base_url: &str,
        api_key: &str,
    ) -> Result<Vec<String>, LlmError> {
        let (ids, _) = self
            .health_check_with_metadata(provider, base_url, api_key)
            .await?;
        Ok(ids)
    }
}

/// Parses a single SSE line from an OpenAI-compatible `/chat/completions` stream including usage.
pub fn parse_openai_sse_line_with_usage(
    line: &str,
) -> Result<Option<OpenAiParsedLine>, LlmError> {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with(':') {
        return Ok(None);
    }

    let payload = match trimmed.strip_prefix("data:") {
        Some(rest) => rest.trim(),
        None => return Ok(None),
    };

    if payload.is_empty() {
        return Ok(None);
    }
    if payload == "[DONE]" {
        return Ok(Some(OpenAiParsedLine {
            delta: String::new(),
            is_done_marker: true,
            finish_reason_seen: true,
            usage: None,
        }));
    }

    let chunk: OpenAiStreamChunk =
        serde_json::from_str(payload).map_err(|e| LlmError::Parse(e.to_string()))?;

    if let Some(err) = chunk.error {
        return Err(LlmError::Provider(err.message));
    }

    let usage = chunk.usage.and_then(|u| {
        let prompt = u.prompt_tokens.unwrap_or(0);
        let completion = u.completion_tokens.unwrap_or(0);
        let total = u.total_tokens.unwrap_or_else(|| prompt.saturating_add(completion));
        if prompt == 0 && completion == 0 && total == 0 {
            return None;
        }
        Some(LlmUsage {
            prompt_tokens: prompt,
            completion_tokens: completion,
            total_tokens: total,
            cached_tokens: u.prompt_tokens_details.and_then(|d| d.cached_tokens),
        })
    });

    let choice = chunk.choices.into_iter().next();
    let delta = choice
        .as_ref()
        .and_then(|c| c.delta.as_ref())
        .and_then(|d| d.content.clone())
        .unwrap_or_default();
    let finish_reason_seen = choice.as_ref().and_then(|c| c.finish_reason.as_ref()).is_some();

    if delta.is_empty() && !finish_reason_seen && usage.is_none() {
        return Ok(None);
    }

    Ok(Some(OpenAiParsedLine {
        delta,
        is_done_marker: false,
        finish_reason_seen,
        usage,
    }))
}

/// Parses a single SSE line from an OpenAI-compatible `/chat/completions` stream.
/// Returns `Ok(Some((delta_text, is_done)))`, `Ok(None)` for comments/keepalives/blank lines.
pub fn parse_openai_sse_line(line: &str) -> Result<Option<(String, bool)>, LlmError> {
    Ok(parse_openai_sse_line_with_usage(line)?
        .map(|p| (p.delta, p.is_done_marker || p.finish_reason_seen)))
}

impl LlmProvider for OpenAiCompatProvider {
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
            let endpoint = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));
            let wire_model = normalize_model_for_wire(&config.provider, &config.base_url, &config.model);

            // OpenRouter & Anthropic handle usage natively; for other OpenAI-compat providers,
            // request `stream_options.include_usage = true` with automatic 400 fallback.
            let is_anthropic = config.provider.trim().eq_ignore_ascii_case("anthropic")
                || config
                    .base_url
                    .to_ascii_lowercase()
                    .contains("api.anthropic.com");
            let request_stream_options =
                !config.provider.trim().eq_ignore_ascii_case("openrouter") && !is_anthropic;
            let max_tokens = if is_anthropic { Some(4096) } else { None };
            let payload = OpenAiChatRequest {
                model: &wire_model,
                messages,
                temperature: config.temperature,
                stream: true,
                max_tokens,
                stream_options: if request_stream_options {
                    Some(OpenAiStreamOptions {
                        include_usage: true,
                    })
                } else {
                    None
                },
            };

            let mut resp = Self::apply_headers(
                self.client.post(&endpoint).json(&payload),
                &config.provider,
                &config.base_url,
                &config.api_key,
            )
            .send()
            .await
            .map_err(|e| {
                LlmError::Network(format!(
                    "Failed to connect to {} at {endpoint}: {e}",
                    config.provider
                ))
            })?;

            // Safe fallback if a custom OpenAI-compat endpoint rejects `stream_options` with HTTP 400
            if request_stream_options && resp.status() == reqwest::StatusCode::BAD_REQUEST {
                let err_body = resp.text().await.unwrap_or_default();
                let lower = err_body.to_ascii_lowercase();
                if lower.contains("stream_options") || lower.contains("include_usage") {
                    let fallback_payload = OpenAiChatRequest {
                        model: &wire_model,
                        messages,
                        temperature: config.temperature,
                        stream: true,
                        max_tokens,
                        stream_options: None,
                    };
                    resp = Self::apply_headers(
                        self.client.post(&endpoint).json(&fallback_payload),
                        &config.provider,
                        &config.base_url,
                        &config.api_key,
                    )
                    .send()
                    .await
                    .map_err(|e| {
                        LlmError::Network(format!(
                            "Failed to connect to {} at {endpoint}: {e}",
                            config.provider
                        ))
                    })?;
                } else {
                    return Err(LlmError::Provider(format!(
                        "{} error (HTTP 400): {}",
                        config.provider,
                        err_body.chars().take(300).collect::<String>()
                    )));
                }
            }

            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(LlmError::Provider(format!(
                    "{} error (HTTP {status}): {}",
                    config.provider,
                    body.chars().take(300).collect::<String>()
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
                    if let Some(parsed) = parse_openai_sse_line_with_usage(&line)? {
                        if let Some(u) = parsed.usage {
                            last_usage = Some(u);
                        }
                        if !parsed.delta.is_empty() {
                            on_delta(parsed.delta);
                        }
                        // Only stop on `[DONE]` — NOT on `finish_reason`, because OpenAI-compat
                        // streams emit the final `usage`-only chunk right AFTER `finish_reason`.
                        if parsed.is_done_marker {
                            return Ok(last_usage);
                        }
                    }
                }
            }

            if !line_buffer.trim().is_empty() {
                if let Some(parsed) = parse_openai_sse_line_with_usage(&line_buffer)? {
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
    fn parses_openai_sse_chunks_trailing_usage_and_done_marker() {
        let c1 = r#"data: {"choices":[{"delta":{"content":"مرحباً "},"finish_reason":null}]}"#;
        let c2 = r#"data: {"choices":[{"delta":{"content":"عمر"},"finish_reason":"stop"}]}"#;
        let usage_chunk = r#"data: {"choices":[],"usage":{"prompt_tokens":2400,"completion_tokens":180,"total_tokens":2580,"prompt_tokens_details":{"cached_tokens":1600}}}"#;
        let done = "data: [DONE]";

        assert_eq!(
            parse_openai_sse_line(c1).unwrap(),
            Some(("مرحباً ".to_string(), false))
        );
        let p2 = parse_openai_sse_line_with_usage(c2).unwrap().unwrap();
        assert_eq!(p2.delta, "عمر");
        assert!(p2.finish_reason_seen);
        assert!(!p2.is_done_marker);

        let p_usage = parse_openai_sse_line_with_usage(usage_chunk)
            .unwrap()
            .unwrap();
        assert_eq!(
            p_usage.usage,
            Some(LlmUsage {
                prompt_tokens: 2400,
                completion_tokens: 180,
                total_tokens: 2580,
                cached_tokens: Some(1600),
            })
        );
        assert!(!p_usage.is_done_marker);

        let p_done = parse_openai_sse_line_with_usage(done).unwrap().unwrap();
        assert!(p_done.is_done_marker);
        assert_eq!(parse_openai_sse_line(": keepalive").unwrap(), None);
        assert_eq!(parse_openai_sse_line("").unwrap(), None);
    }

    #[test]
    fn surfaces_cloud_provider_error_chunk() {
        let err = r#"data: {"error":{"message":"Invalid API key"}}"#;
        let res = parse_openai_sse_line(err);
        assert!(res.is_err());
        assert!(res.unwrap_err().to_string().contains("Invalid API key"));
    }
}
