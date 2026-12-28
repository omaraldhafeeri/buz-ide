import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";

export interface WireChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatContextPayload {
  filePath: string | null;
  fileName: string;
  language: string;
  line: number | null;
  col: number | null;
  selectedText: string | null;
  surroundingCode: string | null;
  extraFiles: string[];
  activeTodos?: string | null;
  terminalOutput?: string | null;
  repoMapContext?: string | null;
}

export type AgentMode = "mentor" | "coder" | "creator";
export type AgentPermission = "read_only" | "read_write" | "full_access";

export interface AgentStepEvent {
  requestId: string;
  stepId: string;
  tool: string;
  label: string;
  status: "running" | "waiting" | "done" | "error";
  detail?: string | null;
  inputBrief?: string | null;
  outputBrief?: string | null;
}

export interface AgentEditEvent {
  requestId: string;
  id: string;
  path: string;
  isNewFile: boolean;
  summary: string;
  diff: string;
  newContent: string;
  autoApplied?: boolean;
  actionKind?: "edit" | "command";
}

export interface ProposedEdit extends AgentEditEvent {
  status: "pending" | "applying" | "applied" | "rejected";
  error?: string | null;
}

export interface AppliedEditResponse {
  fullPath: string;
  relativePath: string;
}

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number | null;
}

export interface LlmChunkEvent {
  requestId: string;
  delta: string;
  done: boolean;
  error: string | null;
  contextFiles: string[];
  usage?: LlmUsage | null;
}

export interface LlmHealthResponse {
  reachable: boolean;
  provider: string;
  model: string;
  availableModels: string[];
  error: string | null;
  modelContextLengths?: Record<string, number>;
  activeContextLength?: number | null;
}

export interface LlmKeyStatus {
  configured: boolean;
  source: "keychain" | "env" | "none";
  envVar: string | null;
}

export interface LlmProviderPreset {
  id: string;
  label: string;
  shortName: string;
  kind: "local" | "cloud";
  defaultBaseUrl: string;
  defaultModel: string;
  envVar: string | null;
  requiresKey: boolean;
  sampleModels: string[];
}

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  {
    id: "ollama",
    label: "Ollama (Local — Private)",
    shortName: "Ollama",
    kind: "local",
    defaultBaseUrl: "http://localhost:11434",
    defaultModel: "qwen2.5-coder:7b",
    envVar: null,
    requiresKey: false,
    sampleModels: [
      "qwen2.5-coder:7b",
      "qwen2.5-coder:14b",
      "deepseek-coder-v2:16b",
      "llama3.2:3b",
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter (Cloud — Free & Paid Models)",
    shortName: "OpenRouter",
    kind: "cloud",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "qwen/qwen-2.5-coder-32b-instruct",
    envVar: "OPENROUTER_API_KEY",
    requiresKey: true,
    sampleModels: [
      "qwen/qwen-2.5-coder-32b-instruct",
      "deepseek/deepseek-chat",
      "google/gemini-2.5-flash",
      "anthropic/claude-3.5-sonnet",
      "meta-llama/llama-3.3-70b-instruct:free",
    ],
  },
  {
    id: "groq",
    label: "Groq (Cloud — Ultra-Fast Free Tier)",
    shortName: "Groq",
    kind: "cloud",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    envVar: "GROQ_API_KEY",
    requiresKey: true,
    sampleModels: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "qwen-2.5-coder-32b",
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini (Cloud — OpenAI Compat)",
    shortName: "Gemini",
    kind: "cloud",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    envVar: "GEMINI_API_KEY",
    requiresKey: true,
    sampleModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  },
  {
    id: "openai",
    label: "OpenAI (Cloud)",
    shortName: "OpenAI",
    kind: "cloud",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    envVar: "OPENAI_API_KEY",
    requiresKey: true,
    sampleModels: ["gpt-4o-mini", "gpt-4o", "o3-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic Claude (Cloud)",
    shortName: "Anthropic",
    kind: "cloud",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-20250514",
    envVar: "ANTHROPIC_API_KEY",
    requiresKey: true,
    sampleModels: ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest"],
  },
  {
    id: "deepseek",
    label: "DeepSeek (Cloud)",
    shortName: "DeepSeek",
    kind: "cloud",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    envVar: "DEEPSEEK_API_KEY",
    requiresKey: true,
    sampleModels: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "custom",
    label: "Custom OpenAI-Compatible (LM Studio / vLLM / Proxy)",
    shortName: "Custom",
    kind: "cloud",
    defaultBaseUrl: "http://localhost:1234/v1",
    defaultModel: "local-model",
    envVar: "BUZ_LLM_API_KEY",
    requiresKey: false,
    sampleModels: [],
  },
];

/**
 * Auto-detects the cloud LLM provider from well-known API key prefixes.
 * Returns null if the prefix does not match a known provider format.
 */
export function detectProviderFromApiKey(apiKey: string): string | null {
  const key = apiKey.trim();
  if (!key) return null;
  if (key.startsWith("sk-ant-")) return "anthropic";
  if (key.startsWith("sk-or-v1-")) return "openrouter";
  if (key.startsWith("gsk_")) return "groq";
  if (key.startsWith("AIza")) return "gemini";
  if (key.startsWith("sk-proj-") || (key.startsWith("sk-") && key.length >= 20)) {
    return "openai";
  }
  return null;
}

export function getProviderPreset(providerId: string): LlmProviderPreset {
  const norm = providerId.trim().toLowerCase();
  return (
    LLM_PROVIDER_PRESETS.find((p) => p.id === norm) ?? LLM_PROVIDER_PRESETS[0]
  );
}

/**
 * Determines whether the active provider + base_url sends code snippets over the network
 * to an external cloud host (true) vs staying strictly local on localhost/127.0.0.1 (false).
 */
export function isCloudProvider(provider: string, baseUrl?: string): boolean {
  const norm = provider.trim().toLowerCase();
  if (norm === "ollama") {
    if (!baseUrl) return false;
    return !/^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(
      baseUrl.trim()
    );
  }
  if (norm === "custom" && baseUrl) {
    return !/^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(
      baseUrl.trim()
    );
  }
  return true;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

// Browser-preview in-memory keychain simulator (never persisted to config.json or localStorage)
const previewKeyVault = new Map<string, boolean>();

export function resetPreviewKeyVault(): void {
  previewKeyVault.clear();
}

/** Detects RTL (Arabic/Hebrew/Persian) vs LTR for a chat message or input string. */
export function detectTextDirection(text: string): "rtl" | "ltr" {
  const rtlChars = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  return rtlChars && rtlChars.length > 0 ? "rtl" : "ltr";
}

export async function getLlmKeyStatus(provider: string): Promise<LlmKeyStatus> {
  const preset = getProviderPreset(provider);
  if (!isTauriRuntime()) {
    const saved = previewKeyVault.get(preset.id) ?? false;
    return {
      configured: saved,
      source: saved ? "keychain" : "none",
      envVar: preset.envVar,
    };
  }
  return invoke<LlmKeyStatus>("llm_get_key_status", { provider: preset.id });
}

export async function setLlmApiKey(
  provider: string,
  apiKey: string
): Promise<LlmKeyStatus> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new Error("API key cannot be empty.");
  }
  const preset = getProviderPreset(provider);
  if (!isTauriRuntime()) {
    previewKeyVault.set(preset.id, true);
    return {
      configured: true,
      source: "keychain",
      envVar: preset.envVar,
    };
  }
  return invoke<LlmKeyStatus>("llm_set_api_key", {
    provider: preset.id,
    apiKey: trimmed,
  });
}

export async function deleteLlmApiKey(provider: string): Promise<LlmKeyStatus> {
  const preset = getProviderPreset(provider);
  if (!isTauriRuntime()) {
    previewKeyVault.delete(preset.id);
    return {
      configured: false,
      source: "none",
      envVar: preset.envVar,
    };
  }
  return invoke<LlmKeyStatus>("llm_delete_api_key", { provider: preset.id });
}

export async function checkLlmHealth(): Promise<LlmHealthResponse> {
  if (!isTauriRuntime()) {
    return {
      reachable: false,
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      availableModels: [],
      error: "Browser preview mode (run inside Tauri desktop app for live Ollama).",
    };
  }
  return invoke<LlmHealthResponse>("llm_health");
}

export async function testLlmConnection(
  provider: string,
  baseUrl: string,
  model: string,
  apiKey?: string
): Promise<LlmHealthResponse> {
  const preset = getProviderPreset(provider);
  if (!isTauriRuntime()) {
    if (preset.id === "ollama" && baseUrl.includes("localhost")) {
      return {
        reachable: true,
        provider: preset.id,
        model,
        availableModels: preset.sampleModels,
        error: null,
      };
    }
    const hasKey = Boolean(apiKey?.trim()) || previewKeyVault.get(preset.id);
    if (preset.requiresKey && !hasKey) {
      return {
        reachable: false,
        provider: preset.id,
        model,
        availableModels: [],
        error: `No API key saved for ${preset.shortName}. Save your key to OS Keychain first.`,
      };
    }
    return {
      reachable: true,
      provider: preset.id,
      model,
      availableModels: preset.sampleModels,
      error: null,
    };
  }
  return invoke<LlmHealthResponse>("llm_test_connection", {
    provider: preset.id,
    baseUrl,
    model,
    apiKey: apiKey?.trim() ? apiKey.trim() : null,
  });
}

export async function sendChatStream(
  requestId: string,
  messages: WireChatMessage[],
  context: ChatContextPayload | null,
  mode: AgentMode = "mentor",
  permission: AgentPermission = "read_write"
): Promise<string[]> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri runtime required to stream from LLM provider.");
  }
  return invoke<string[]>("chat_send", {
    requestId,
    messages,
    context,
    mode,
    permission,
  });
}

export async function cancelChatStream(requestId: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("chat_cancel", { requestId });
}

export async function onLlmChunk(
  handler: (event: LlmChunkEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<LlmChunkEvent>("llm://chunk", (ev) => handler(ev.payload));
}

export async function onAgentStep(
  handler: (event: AgentStepEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<AgentStepEvent>("agent://step", (ev) => handler(ev.payload));
}

export async function onAgentEdit(
  handler: (event: AgentEditEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<AgentEditEvent>("agent://edit", (ev) => handler(ev.payload));
}

export async function applyAgentEdit(
  path: string,
  newContent: string
): Promise<AppliedEditResponse> {
  if (!isTauriRuntime()) {
    return { fullPath: path, relativePath: path };
  }
  return invoke<AppliedEditResponse>("agent_apply_edit", {
    path,
    newContent,
  });
}

export async function resolveAgentEdit(
  editId: string,
  approved: boolean,
  path: string,
  newContent: string,
  actionKind?: "edit" | "command"
): Promise<AppliedEditResponse | null> {
  if (!isTauriRuntime()) {
    return approved && actionKind !== "command"
      ? { fullPath: path, relativePath: path }
      : null;
  }
  return invoke<AppliedEditResponse | null>("agent_resolve_edit", {
    editId,
    approved,
    path,
    newContent,
    actionKind,
  });
}


/**
 * Normalizes a model ID for wire transmission.
 * Strips Gemini's `models/` prefix (which causes HTTP 400 on `/v1beta/openai/chat/completions`),
 * while preserving required vendor prefixes for OpenRouter (`anthropic/...`) and Groq (`meta-llama/...`).
 */
export function normalizeModelWireId(
  rawId: string,
  providerPreset: string,
  baseUrl?: string
): string {
  const trimmed = rawId.trim();
  const isGemini =
    providerPreset.trim().toLowerCase() === "gemini" ||
    (baseUrl ?? "").toLowerCase().includes("generativelanguage.googleapis.com");
  if (isGemini && trimmed.startsWith("models/")) {
    return trimmed.slice("models/".length);
  }
  return trimmed;
}

/**
 * Formats a clean, short model name for UI display without mutating the underlying wire ID.
 * Examples:
 * - `models/gemini-2.5-flash` -> `gemini-2.5-flash`
 * - `anthropic/claude-3.5-sonnet` -> `claude-3.5-sonnet`
 * - `meta-llama/llama-4-scout-17b-16e-instruct` -> `llama-4-scout-17b-16e-instruct`
 */
export function formatModelDisplayName(rawId: string): string {
  const trimmed = rawId.trim();
  if (!trimmed) return "";
  const withoutModels = trimmed.startsWith("models/")
    ? trimmed.slice("models/".length)
    : trimmed;
  const slashIdx = withoutModels.lastIndexOf("/");
  if (slashIdx >= 0 && slashIdx < withoutModels.length - 1) {
    return withoutModels.slice(slashIdx + 1);
  }
  return withoutModels;
}

const NON_CHAT_MODEL_PATTERN =
  /(^|[/-])(embedding|text-embedding|imagen|veo|aqa|tts|whisper|dall-e|moderation|babbage|davinci|audio|realtime|transcribe|sora|lyria|chirp)($|[/-])/i;

export function isChatCapableModel(rawId: string): boolean {
  const shortName = formatModelDisplayName(rawId);
  if (!shortName) return false;
  return !NON_CHAT_MODEL_PATTERN.test(shortName);
}

/**
 * Cleans, deduplicates, filters out non-chat utility models, and prioritizes flagship chat models.
 */
export function sortAndCleanDiscoveredModels(
  models: string[],
  providerPreset: string,
  baseUrl?: string
): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const m of models) {
    const wire = normalizeModelWireId(m, providerPreset, baseUrl);
    if (!wire || seen.has(wire)) continue;
    if (!isChatCapableModel(wire)) continue;
    seen.add(wire);
    cleaned.push(wire);
  }

  const preset = providerPreset.trim().toLowerCase();
  return cleaned.sort((a, b) => {
    if (preset === "gemini") {
      const aGem = a.toLowerCase().startsWith("gemini-") ? 0 : 1;
      const bGem = b.toLowerCase().startsWith("gemini-") ? 0 : 1;
      if (aGem !== bGem) return aGem - bGem;
    }
    return formatModelDisplayName(a).localeCompare(formatModelDisplayName(b));
  });
}

/**
 * Strips Arabic combining tashkeel/tanwin diacritics (U+064B–U+0652, U+0670) from prose
 * so WebKitGTK + IBM Plex Sans Arabic always forms clean Lam-Alef (لا) ligatures and never
 * renders floating/misaligned marks on words like أهلاً, أولاً, اسماً.
 * Preserves all Arabic letters and hamzas (أ إ آ ؤ ئ ء). Never call on code blocks.
 */
export function normalizeArabicDisplay(text: string): string {
  return text.replace(/[ً-ْٰ]/g, "");
}
