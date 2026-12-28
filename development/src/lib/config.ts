import { invoke } from "@tauri-apps/api/core";

export interface SavedLlmProvider {
  id: string;
  preset: string;
  name: string;
  kind: "local" | "cloud";
  base_url: string;
  has_key?: boolean;
}

export interface LlmConfig {
  provider: string;
  base_url: string;
  model: string;
  api_key: string;
  temperature: number;
  active_provider_id?: string;
  providers?: SavedLlmProvider[];
}

export interface TimersConfig {
  auto_sync_idle_minutes: number;
  stuck_split_idle_minutes: number;
  max_sub_splits_per_task: number;
  require_window_focus: boolean;
}

export interface EditorConfig {
  auto_save_background: boolean;
  auto_save_interval_minutes: number;
  todo_titles_language: string;
  chat_language: string;
  font_size: number;
  word_wrap: boolean;
  tab_size: number;
  show_line_numbers: boolean;
  font_family?: string;
  ui_font_family?: string;
  ui_scale?: "compact" | "default" | "comfortable";
  ui_zoom?: number;
}

export interface TerminalConfig {
  position: "bottom" | "right" | "left";
  shell: string;
}

export interface RunConfig {
  default_mode: "file" | "project";
  project_command: string;
  file_commands: Record<string, string>;
}

export interface WorkspaceConfig {
  respect_gitignore: boolean;
  ignore_patterns: string[];
}

export interface ExtensionsConfig {
  registry_url: string;
  auto_add_user_path: boolean;
  trusted_hosts: string[];
}

export interface AppConfig {
  llm: LlmConfig;
  timers: TimersConfig;
  editor: EditorConfig;
  terminal: TerminalConfig;
  run: RunConfig;
  workspace: WorkspaceConfig;
  extensions: ExtensionsConfig;
}

export interface LoadedConfigResponse {
  config: AppConfig;
  path: string;
}

export const FALLBACK_CONFIG: AppConfig = {
  llm: {
    provider: "ollama",
    base_url: "http://localhost:11434",
    model: "",
    api_key: "",
    temperature: 0.3,
    active_provider_id: "",
    providers: [],
  },
  timers: {
    auto_sync_idle_minutes: 5,
    stuck_split_idle_minutes: 30,
    max_sub_splits_per_task: 2,
    require_window_focus: true,
  },
  editor: {
    auto_save_background: true,
    auto_save_interval_minutes: 1,
    todo_titles_language: "en",
    chat_language: "auto",
    font_size: 14,
    word_wrap: true,
    tab_size: 2,
    show_line_numbers: true,
    font_family: "JetBrains Mono",
    ui_font_family: "default",
    ui_scale: "default",
    ui_zoom: 1.0,
  },
  terminal: {
    position: "bottom",
    shell: "auto",
  },
  run: {
    default_mode: "file",
    project_command: "",
    file_commands: {
      ".py": 'python "${file}"',
      ".go": 'go run "${file}"',
      ".js": 'node "${file}"',
      ".c": 'gcc "${file}" -o "${fileDir}/${fileNameNoExt}" && "${fileDir}/${fileNameNoExt}"',
      ".cpp": 'g++ "${file}" -o "${fileDir}/${fileNameNoExt}" && "${fileDir}/${fileNameNoExt}"',
      ".java": 'javac "${file}" && java -cp "${fileDir}" "${fileNameNoExt}"',
      ".rs": 'rustc "${file}" -o "${fileDir}/${fileNameNoExt}" && "${fileDir}/${fileNameNoExt}"',
    },
  },
  workspace: {
    respect_gitignore: true,
    ignore_patterns: ["node_modules", "target", "dist", "build", ".git", "__pycache__"],
  },
  extensions: {
    registry_url: "https://raw.githubusercontent.com/omaraldhafeeri/buz-extensions/main/index.json",
    auto_add_user_path: true,
    trusted_hosts: [
      "go.dev",
      "github.com",
      "raw.githubusercontent.com",
      "objects.githubusercontent.com",
      "release-assets.githubusercontent.com",
      "static.rust-lang.org",
      "adoptium.net",
      "api.adoptium.net",
      "llvm.org",
      "nodejs.org",
    ],
  },
};

const BROWSER_STORAGE_KEY = "buz_ide_preview_config_v1";
let previewConfigCache: AppConfig | null = null;

export function resetPreviewConfigCache(): void {
  previewConfigCache = null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function normalizeConfig(raw: Partial<AppConfig>): AppConfig {
  return {
    llm: {
      ...FALLBACK_CONFIG.llm,
      ...(raw.llm ?? {}),
      providers: Array.isArray(raw.llm?.providers)
        ? raw.llm.providers.map((prov) => ({ ...prov }))
        : [],
    },
    timers: { ...FALLBACK_CONFIG.timers, ...(raw.timers ?? {}) },
    editor: { ...FALLBACK_CONFIG.editor, ...(raw.editor ?? {}) },
    terminal: { ...FALLBACK_CONFIG.terminal, ...(raw.terminal ?? {}) },
    run: {
      ...FALLBACK_CONFIG.run,
      ...(raw.run ?? {}),
      file_commands: {
        ...FALLBACK_CONFIG.run.file_commands,
        ...(raw.run?.file_commands ?? {}),
      },
    },
    workspace: {
      ...FALLBACK_CONFIG.workspace,
      ...(raw.workspace ?? {}),
      ignore_patterns: raw.workspace?.ignore_patterns
        ? [...raw.workspace.ignore_patterns]
        : [...FALLBACK_CONFIG.workspace.ignore_patterns],
    },
    extensions: {
      ...FALLBACK_CONFIG.extensions,
      ...(raw.extensions ?? {}),
      registry_url:
        raw.extensions?.registry_url && raw.extensions.registry_url.trim().length > 0
          ? raw.extensions.registry_url
          : FALLBACK_CONFIG.extensions.registry_url,
      trusted_hosts: raw.extensions?.trusted_hosts
        ? [...raw.extensions.trusted_hosts]
        : [...FALLBACK_CONFIG.extensions.trusted_hosts],
    },
  };
}

export function validateConfig(cfg: AppConfig): string | null {
  if (!cfg.llm.provider.trim()) return "LLM provider cannot be empty.";
  if (!cfg.llm.base_url.trim()) return "LLM base URL cannot be empty.";
  // cfg.llm.model may be empty until a provider & model are selected
  if (Number.isNaN(cfg.llm.temperature) || cfg.llm.temperature < 0 || cfg.llm.temperature > 2) {
    return "Temperature must be between 0.0 and 2.0.";
  }
  if (cfg.timers.auto_sync_idle_minutes <= 0) {
    return "Auto-Sync idle minutes must be greater than 0.";
  }
  if (cfg.timers.stuck_split_idle_minutes <= 0) {
    return "Stuck-Split idle minutes must be greater than 0.";
  }
  if (cfg.timers.max_sub_splits_per_task < 1) {
    return "Max sub-splits per task must be at least 1.";
  }
  if (cfg.editor.auto_save_interval_minutes <= 0) {
    return "Auto-save interval must be greater than 0.";
  }
  const uiZoom = cfg.editor.ui_zoom ?? 1.0;
  if (Number.isNaN(uiZoom) || uiZoom < 0.8 || uiZoom > 1.5) {
    return "Interface zoom must be between 80% and 150%.";
  }
  if (cfg.editor.font_size < 8 || cfg.editor.font_size > 32) {
    return "Editor font size must be between 8 and 32 px.";
  }
  if (cfg.editor.tab_size < 2 || cfg.editor.tab_size > 8) {
    return "Editor tab size must be between 2 and 8 spaces.";
  }
  return null;
}

export async function loadAppConfig(): Promise<LoadedConfigResponse> {
  if (!isTauriRuntime()) {
    try {
      const saved =
        typeof window !== "undefined" && window.localStorage
          ? window.localStorage.getItem(BROWSER_STORAGE_KEY)
          : null;
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<AppConfig>;
        previewConfigCache = normalizeConfig(parsed);
        return {
          config: previewConfigCache,
          path: "browser-preview (config.json)",
        };
      }
    } catch {
      // Fall back to cache/defaults
    }
    if (previewConfigCache) {
      return {
        config: normalizeConfig(previewConfigCache),
        path: "browser-preview (config.json)",
      };
    }
    return {
      config: normalizeConfig(FALLBACK_CONFIG),
      path: "browser-preview (config.example.json)",
    };
  }
  const res = await invoke<LoadedConfigResponse>("load_config");
  return { config: normalizeConfig(res.config), path: res.path };
}

export async function saveAppConfig(config: AppConfig): Promise<LoadedConfigResponse> {
  const validationError = validateConfig(config);
  if (validationError) {
    throw new Error(validationError);
  }
  const normalized = normalizeConfig(config);
  if (!isTauriRuntime()) {
    previewConfigCache = normalized;
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch {
      // Ignore storage quota errors in preview
    }
    return {
      config: normalized,
      path: "browser-preview (config.json)",
    };
  }
  const res = await invoke<LoadedConfigResponse>("save_config", { config: normalized });
  return { config: normalizeConfig(res.config), path: res.path };
}
