import { useCallback, useEffect, useMemo, useState } from "react";
import { AiProvidersManager } from "@/components/settings/AiProvidersManager";
import { ThemeSettingsSection } from "@/components/settings/ThemeSettingsSection";
import { McpServersSection } from "@/components/settings/McpServersSection";
import {
  Sparkles,
  Palette,
  Code2,
  Terminal,
  ShieldCheck,
  FolderCog,
  Search,
  X,
  FileCode2,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  Plus,
  Trash2,
  Check,
  Loader2,
  Plug,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  AppConfig,
  FALLBACK_CONFIG,
  normalizeConfig,
  validateConfig,
} from "@/lib/config";
import { SettingsSectionId, useConfigStore } from "@/store/configStore";
import { useThemeStore } from "@/store/themeStore";
import { useUpdaterStore } from "@/store/updaterStore";
import { useWorkspaceStore } from "@/store/workspaceStore";
import {
  applyUiZoom,
  clampUiZoom,
  resolveCodeFontStack,
  UI_SCALE_OPTIONS,
  UI_ZOOM_DEFAULT,
  UI_ZOOM_MAX,
  UI_ZOOM_MIN,
  UI_ZOOM_STEP,
  UiScale,
} from "@/lib/fonts";
import { cn } from "@/lib/utils";

interface SectionMeta {
  id: SettingsSectionId;
  label: string;
  description: string;
  icon: typeof Sparkles;
  keywords: string[];
}

const SECTIONS: SectionMeta[] = [
  {
    id: "ai",
    label: "AI Mentor",
    description: "Local LLM provider, Ollama models, and Anti-Autopilot timers.",
    icon: Sparkles,
    keywords: [
      "ai",
      "mentor",
      "llm",
      "ollama",
      "model",
      "temperature",
      "api",
      "url",
      "timer",
      "sync",
      "stuck",
      "split",
      "focus",
      "connection",
    ],
  },
  {
    id: "mcp",
    label: "MCP Servers",
    description: "Connect Model Context Protocol (stdio) tools for Buz Coder & Hashline editing.",
    icon: Plug,
    keywords: [
      "mcp",
      "model context protocol",
      "servers",
      "tools",
      "stdio",
      "filesystem",
      "github",
      "sqlite",
      "hashline",
      "agent",
    ],
  },
  {
    id: "appearance",
    label: "Appearance & Themes",
    description: "Buz Theme Contract v1.0, atomic hot-reload themes, and custom JSON manifests.",
    icon: Palette,
    keywords: [
      "appearance",
      "theme",
      "themes",
      "dark",
      "light",
      "color",
      "colors",
      "zinc",
      "cobalt",
      "emerald",
      "amber",
      "contrast",
      "custom",
      "json",
    ],
  },
  {
    id: "editor",
    label: "Editor",
    description: "Typography, indentation, wrapping, auto-save, and language.",
    icon: Code2,
    keywords: [
      "editor",
      "font",
      "size",
      "tab",
      "wrap",
      "word wrap",
      "line",
      "numbers",
      "auto",
      "save",
      "language",
      "arabic",
      "english",
      "chat",
      "todo",
    ],
  },
  {
    id: "terminal",
    label: "Terminal & Run",
    description: "Integrated shell layout and per-language run commands.",
    icon: Terminal,
    keywords: [
      "terminal",
      "shell",
      "position",
      "bottom",
      "right",
      "left",
      "run",
      "command",
      "project",
      "file",
      "python",
      "go",
      "rust",
      "java",
      "gcc",
    ],
  },
  {
    id: "extensions",
    label: "Extensions & Security",
    description: "Zero-Trust registry, PATH integration, and trusted download hosts.",
    icon: ShieldCheck,
    keywords: [
      "extensions",
      "marketplace",
      "security",
      "registry",
      "path",
      "trusted",
      "hosts",
      "zero-trust",
      "domains",
    ],
  },
  {
    id: "workspace",
    label: "Workspace & App",
    description: "Explorer ignore rules, .gitignore handling, and app updates.",
    icon: FolderCog,
    keywords: [
      "workspace",
      "gitignore",
      "ignore",
      "patterns",
      "files",
      "explorer",
      "updates",
      "updater",
      "version",
    ],
  },
];

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function ToggleSwitch({
  checked,
  onChange,
  id,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  id?: string;
  ariaLabel: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        checked
          ? "border-foreground bg-foreground"
          : "border-border bg-accent"
      )}
    >
      <span
        className={cn(
          "pointer-events-none block h-3.5 w-3.5 rounded-full transition-transform",
          checked
            ? "translate-x-4 rtl:-translate-x-4 bg-background"
            : "translate-x-0.5 rtl:-translate-x-0.5 bg-muted-foreground"
        )}
      />
    </button>
  );
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-medium text-foreground">{title}</div>
        {description && (
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsModal() {
  const {
    config,
    configPath,
    saving,
    settingsOpen,
    settingsSection,
    saveConfig,
    closeSettings,
  } = useConfigStore();
  const { openFile } = useWorkspaceStore();
  const {
    status: updateStatus,
    updateInfo,
    checkManually,
  } = useUpdaterStore();

  const baseConfig = useMemo(
    () => normalizeConfig(config ?? FALLBACK_CONFIG),
    [config]
  );

  const [draft, setDraft] = useState<AppConfig>(baseConfig);
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>(settingsSection);
  const [searchQuery, setSearchQuery] = useState("");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Live LLM connection, model picker & OS Keychain state

  // Add-item inputs for dynamic lists
  const [newHost, setNewHost] = useState("");
  const [newIgnorePattern, setNewIgnorePattern] = useState("");
  const [newExtKey, setNewExtKey] = useState("");
  const [newExtCmd, setNewExtCmd] = useState("");

  // Sync draft whenever modal opens
  useEffect(() => {
    if (settingsOpen) {
      setDraft(normalizeConfig(config ?? FALLBACK_CONFIG));
      setActiveSection(settingsSection);
      setSearchQuery("");
      setSaveError(null);
      setConfirmDiscard(false);
    }
  }, [settingsOpen, config, settingsSection]);



  const isDirty = useMemo(
    () => !deepEqual(draft, baseConfig),
    [draft, baseConfig]
  );

  const sectionDirtyMap = useMemo<Record<SettingsSectionId, boolean>>(
    () => ({
      ai:
        !deepEqual(draft.llm, baseConfig.llm) ||
        !deepEqual(draft.timers, baseConfig.timers),
      mcp: false,
      appearance: false,
      editor: !deepEqual(draft.editor, baseConfig.editor),
      terminal:
        !deepEqual(draft.terminal, baseConfig.terminal) ||
        !deepEqual(draft.run, baseConfig.run),
      extensions: !deepEqual(draft.extensions, baseConfig.extensions),
      workspace: !deepEqual(draft.workspace, baseConfig.workspace),
    }),
    [draft, baseConfig]
  );

  const requestClose = useCallback(() => {
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      closeSettings();
    }
  }, [isDirty, closeSettings]);

  const handleCancel = useCallback(() => {
    setDraft(baseConfig);
    setSaveError(null);
    setConfirmDiscard(false);
    closeSettings();
  }, [baseConfig, closeSettings]);

  const handleSave = useCallback(async () => {
    const err = validateConfig(draft);
    if (err) {
      setSaveError(err);
      return;
    }
    setSaveError(null);
    try {
      await saveConfig(draft);
      setConfirmDiscard(false);
      closeSettings();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  }, [draft, saveConfig, closeSettings]);

  // Escape key closes (with dirty guard)
  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [settingsOpen, requestClose]);

  const handleResetSection = () => {
    setSaveError(null);
    setDraft((prev) => {
      const def = normalizeConfig(FALLBACK_CONFIG);
      switch (activeSection) {
        case "ai":
          return { ...prev, llm: def.llm, timers: def.timers };
        case "mcp":
          return prev;
        case "appearance":
          void useThemeStore.getState().resetToDefaultTheme();
          return prev;
        case "editor":
          return { ...prev, editor: def.editor };
        case "terminal":
          return { ...prev, terminal: def.terminal, run: def.run };
        case "extensions":
          return { ...prev, extensions: def.extensions };
        case "workspace":
          return { ...prev, workspace: def.workspace };
      }
    });
  };

  const handleResetAll = () => {
    setSaveError(null);
    setDraft(normalizeConfig(FALLBACK_CONFIG));
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const visibleSections = useMemo(() => {
    if (!normalizedSearch) return SECTIONS;
    return SECTIONS.filter(
      (s) =>
        s.label.toLowerCase().includes(normalizedSearch) ||
        s.description.toLowerCase().includes(normalizedSearch) ||
        s.keywords.some((k) => k.includes(normalizedSearch))
    );
  }, [normalizedSearch]);

  // If searching and current section is filtered out, auto-select first matching section
  useEffect(() => {
    if (
      normalizedSearch &&
      visibleSections.length > 0 &&
      !visibleSections.some((s) => s.id === activeSection)
    ) {
      setActiveSection(visibleSections[0].id);
    }
  }, [normalizedSearch, visibleSections, activeSection]);

  if (!settingsOpen) return null;


  const previewIndent = " ".repeat(draft.editor.tab_size);

  const addTrustedHost = () => {
    const cleaned = newHost
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (!cleaned) return;
    if (!draft.extensions.trusted_hosts.includes(cleaned)) {
      setDraft((prev) => ({
        ...prev,
        extensions: {
          ...prev.extensions,
          trusted_hosts: [...prev.extensions.trusted_hosts, cleaned],
        },
      }));
    }
    setNewHost("");
  };

  const addIgnorePattern = () => {
    const cleaned = newIgnorePattern.trim();
    if (!cleaned) return;
    if (!draft.workspace.ignore_patterns.includes(cleaned)) {
      setDraft((prev) => ({
        ...prev,
        workspace: {
          ...prev.workspace,
          ignore_patterns: [...prev.workspace.ignore_patterns, cleaned],
        },
      }));
    }
    setNewIgnorePattern("");
  };

  const addFileCommand = () => {
    let ext = newExtKey.trim();
    const cmd = newExtCmd.trim();
    if (!ext || !cmd) return;
    if (!ext.startsWith(".")) ext = `.${ext}`;
    setDraft((prev) => ({
      ...prev,
      run: {
        ...prev.run,
        file_commands: {
          ...prev.run.file_commands,
          [ext]: cmd,
        },
      },
    }));
    setNewExtKey("");
    setNewExtCmd("");
  };

  const activeMeta =
    SECTIONS.find((s) => s.id === activeSection) ?? SECTIONS[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      data-testid="settings-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="flex h-[84vh] max-h-[690px] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl">
        {/* Top Header */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold tracking-tight text-foreground">
              Settings
            </h2>
            <Badge
              variant="secondary"
              className="h-5 px-1.5 font-mono text-[10px] font-normal text-muted-foreground"
            >
              Global
            </Badge>
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              data-testid="settings-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search settings (e.g. ollama, word wrap, shell)..."
              className="h-8 bg-popover ps-8 pe-7 text-xs"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {configPath && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 px-2.5 text-[11px]"
                onClick={() => {
                  void openFile(configPath);
                  closeSettings();
                }}
                title="Open raw config.json in editor"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span>Open JSON</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close Settings"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={requestClose}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Main Split Body */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Category Rail */}
          <nav
            aria-label="Settings Categories"
            className="flex w-44 shrink-0 flex-col justify-between overflow-y-auto border-r border-border bg-card/60 p-2 md:w-52"
          >
            <div className="space-y-0.5">
              {visibleSections.length === 0 ? (
                <div className="px-2.5 py-4 text-xs text-muted-foreground">
                  No matching categories.
                </div>
              ) : (
                visibleSections.map((sec) => {
                  const Icon = sec.icon;
                  const isActive = sec.id === activeSection;
                  const dirty = sectionDirtyMap[sec.id];
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      data-testid={`settings-nav-${sec.id}`}
                      onClick={() => setActiveSection(sec.id)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors",
                        isActive
                          ? "bg-accent/90 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                      )}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{sec.label}</span>
                      </span>
                      {dirty && (
                        <span
                          title="Modified"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400"
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <div className="border-t border-border/60 pt-2 px-2">
              <div className="truncate font-mono text-[10px] text-muted-foreground">
                {configPath ?? "config.json"}
              </div>
              <div className="mt-0.5 text-[10px] text-muted-foreground/70">
                Shortcut: Ctrl+,
              </div>
            </div>
          </nav>

          {/* Right Settings Content */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            {visibleSections.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <Search className="mb-2 h-6 w-6 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  No settings match &ldquo;{searchQuery}&rdquo;
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Try searching for ollama, font, wrap, terminal, or gitignore.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="border-b border-border/60 pb-3">
                  <h3 className="text-sm font-semibold text-foreground">
                    {activeMeta.label}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {activeMeta.description}
                  </p>
                </div>

                {/* SECTION MCP: MCP SERVERS */}
                {activeSection === "mcp" && <McpServersSection />}

                {/* SECTION 1: AI MENTOR */}
                {activeSection === "ai" && (
                  <div className="space-y-6">
                    <AiProvidersManager
                      llm={draft.llm}
                      onChangeLlm={(updater) =>
                        setDraft((prev) => ({
                          ...prev,
                          llm: updater(prev.llm),
                        }))
                      }
                    />

                    {/* Mentor Timers */}
                    <div>
                      <h4 className="mb-2 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                        Learning &amp; Idle Timers
                      </h4>
                      <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
                        <SettingRow
                          title="Auto-Sync Diff Idle (minutes)"
                          description="Minutes of inactivity before syncing your code diff against the active To-Do plan."
                        >
                          <Input
                            type="number"
                            min={0.5}
                            step={0.5}
                            aria-label="Auto-Sync Idle Minutes"
                            value={draft.timers.auto_sync_idle_minutes}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                timers: {
                                  ...prev.timers,
                                  auto_sync_idle_minutes:
                                    parseFloat(e.target.value) || 0,
                                },
                              }))
                            }
                            className="h-8 w-24 font-mono text-xs"
                          />
                        </SettingRow>

                        <SettingRow
                          title="Stuck-Split Threshold (minutes)"
                          description="Time on a single task without completion before offering to break it into smaller hints."
                        >
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            aria-label="Stuck-Split Idle Minutes"
                            value={draft.timers.stuck_split_idle_minutes}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                timers: {
                                  ...prev.timers,
                                  stuck_split_idle_minutes:
                                    parseFloat(e.target.value) || 0,
                                },
                              }))
                            }
                            className="h-8 w-24 font-mono text-xs"
                          />
                        </SettingRow>

                        <SettingRow
                          title="Max Sub-Splits per Task"
                          description="Maximum number of automatic micro-step breakdowns per task."
                        >
                          <Input
                            type="number"
                            min={1}
                            max={10}
                            aria-label="Max Sub-Splits"
                            value={draft.timers.max_sub_splits_per_task}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                timers: {
                                  ...prev.timers,
                                  max_sub_splits_per_task:
                                    parseInt(e.target.value, 10) || 1,
                                },
                              }))
                            }
                            className="h-8 w-24 font-mono text-xs"
                          />
                        </SettingRow>

                        <SettingRow
                          title="Require Window Focus"
                          description="Pause the stuck-detection timer when Buz IDE is minimized or unfocused."
                        >
                          <ToggleSwitch
                            checked={draft.timers.require_window_focus}
                            ariaLabel="Require Window Focus"
                            onChange={(next) =>
                              setDraft((prev) => ({
                                ...prev,
                                timers: {
                                  ...prev.timers,
                                  require_window_focus: next,
                                },
                              }))
                            }
                          />
                        </SettingRow>
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION 2: EDITOR */}
                {activeSection === "appearance" && (
                  <ThemeSettingsSection />
                )}

                {activeSection === "editor" && (
                  <div className="space-y-5">
                    {/* Live Code Preview */}
                    <div className="overflow-hidden rounded-lg border border-border bg-[#0d1117]">
                      <div className="flex items-center justify-between border-b border-border/60 bg-popover px-3 py-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono">preview.ts</span>
                        <span className="font-mono">
                          {draft.editor.font_size}px · {draft.editor.tab_size} spaces ·{" "}
                          {draft.editor.word_wrap ? "Wrap ON" : "Wrap OFF"}
                        </span>
                      </div>
                      <div
                        className={cn(
                          "p-3 font-mono leading-relaxed text-foreground",
                          draft.editor.word_wrap
                            ? "whitespace-pre-wrap break-words"
                            : "whitespace-pre overflow-x-auto"
                        )}
                        style={{ fontSize: `${draft.editor.font_size}px`, fontFamily: resolveCodeFontStack(draft.editor.font_family) }}
                      >
                        <div>
                          {draft.editor.show_line_numbers && (
                            <span className="mr-4 inline-block w-4 select-none text-right text-muted-foreground/60">
                              1
                            </span>
                          )}
                          <span className="text-[#ff7b72]">function</span>{" "}
                          <span className="text-[#d2a8ff]">solveStep</span>(
                          <span className="text-[#ffa657]">hint</span>: string) {"{"}
                        </div>
                        <div>
                          {draft.editor.show_line_numbers && (
                            <span className="mr-4 inline-block w-4 select-none text-right text-muted-foreground/60">
                              2
                            </span>
                          )}
                          <span>{previewIndent}</span>
                          <span className="text-[#ff7b72]">const</span> msg ={" "}
                          <span className="text-[#a5d6ff]">
                            &quot;Build understanding step by step with Buz IDE!&quot;
                          </span>
                          ;
                        </div>
                        <div>
                          {draft.editor.show_line_numbers && (
                            <span className="mr-4 inline-block w-4 select-none text-right text-muted-foreground/60">
                              3
                            </span>
                          )}
                          <span>{previewIndent}</span>
                          <span className="text-[#ff7b72]">return</span> msg + hint;
                        </div>
                        <div>
                          {draft.editor.show_line_numbers && (
                            <span className="mr-4 inline-block w-4 select-none text-right text-muted-foreground/60">
                              4
                            </span>
                          )}
                          {"}"}
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
                      <SettingRow
                        title="Interface Zoom (UI Zoom)"
                        description="Scales the entire Buz IDE window cleanly (80%–150%). Shortcuts: Ctrl+Shift+= / - / 0."
                      >
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label="Zoom out interface"
                            data-testid="ui-zoom-out-btn"
                            disabled={clampUiZoom(draft.editor.ui_zoom) <= UI_ZOOM_MIN}
                            onClick={() => {
                              const next = clampUiZoom(
                                clampUiZoom(draft.editor.ui_zoom) - UI_ZOOM_STEP
                              );
                              setDraft((prev) => ({
                                ...prev,
                                editor: { ...prev.editor, ui_zoom: next },
                              }));
                              void applyUiZoom(next);
                            }}
                            className="h-8 w-8 p-0 font-mono text-sm"
                          >
                            −
                          </Button>
                          <span
                            data-testid="ui-zoom-value"
                            className="w-12 text-center font-mono text-xs text-foreground"
                          >
                            {Math.round(clampUiZoom(draft.editor.ui_zoom) * 100)}%
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label="Zoom in interface"
                            data-testid="ui-zoom-in-btn"
                            disabled={clampUiZoom(draft.editor.ui_zoom) >= UI_ZOOM_MAX}
                            onClick={() => {
                              const next = clampUiZoom(
                                clampUiZoom(draft.editor.ui_zoom) + UI_ZOOM_STEP
                              );
                              setDraft((prev) => ({
                                ...prev,
                                editor: { ...prev.editor, ui_zoom: next },
                              }));
                              void applyUiZoom(next);
                            }}
                            className="h-8 w-8 p-0 font-mono text-sm"
                          >
                            +
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            data-testid="ui-zoom-reset-btn"
                            disabled={clampUiZoom(draft.editor.ui_zoom) === UI_ZOOM_DEFAULT}
                            onClick={() => {
                              setDraft((prev) => ({
                                ...prev,
                                editor: { ...prev.editor, ui_zoom: UI_ZOOM_DEFAULT },
                              }));
                              void applyUiZoom(UI_ZOOM_DEFAULT);
                            }}
                            className="h-8 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                          >
                            Reset
                          </Button>
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="UI Text Size"
                        description="Overall interface scale for menus, explorer, tabs, and chat."
                      >
                        <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                          {UI_SCALE_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              data-testid={`ui-scale-${opt.id}`}
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  editor: {
                                    ...prev.editor,
                                    ui_scale: opt.id as UiScale,
                                  },
                                }))
                              }
                              className={cn(
                                "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                                (draft.editor.ui_scale ?? "default") === opt.id
                                  ? "bg-secondary text-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="UI Font"
                        description="Built-in Inter + IBM Plex Sans Arabic works offline; type any system font to override."
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label="UI Font Family"
                            data-testid="ui-font-family-input"
                            value={draft.editor.ui_font_family ?? "default"}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                editor: {
                                  ...prev.editor,
                                  ui_font_family: e.target.value,
                                },
                              }))
                            }
                            placeholder="default (Inter + IBM Plex Arabic)"
                            className="h-8 w-full max-w-[208px] text-xs sm:w-52"
                          />
                          {(draft.editor.ui_font_family ?? "default") !== "default" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  editor: {
                                    ...prev.editor,
                                    ui_font_family: "default",
                                  },
                                }))
                              }
                              className="h-8 px-2 text-xs text-muted-foreground"
                            >
                              Reset
                            </Button>
                          )}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Code Font"
                        description="Built-in JetBrains Mono works offline; type any installed monospace font (e.g. Fira Code)."
                      >
                        <div className="flex items-center gap-2">
                          <Input
                            aria-label="Code Font Family"
                            data-testid="code-font-family-input"
                            value={draft.editor.font_family ?? "JetBrains Mono"}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                editor: {
                                  ...prev.editor,
                                  font_family: e.target.value,
                                },
                              }))
                            }
                            placeholder="JetBrains Mono"
                            className="h-8 w-full max-w-[208px] font-mono text-xs sm:w-52"
                          />
                          {(draft.editor.font_family ?? "JetBrains Mono") !== "JetBrains Mono" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  editor: {
                                    ...prev.editor,
                                    font_family: "JetBrains Mono",
                                  },
                                }))
                              }
                              className="h-8 px-2 text-xs text-muted-foreground"
                            >
                              Reset
                            </Button>
                          )}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Font Size"
                        description="CodeMirror editor font size in pixels (8–32 px)."
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="range"
                            aria-label="Editor Font Size"
                            data-testid="editor-font-size-slider"
                            min={8}
                            max={32}
                            step={1}
                            value={draft.editor.font_size}
                            onChange={(e) =>
                              setDraft((prev) => ({
                                ...prev,
                                editor: {
                                  ...prev.editor,
                                  font_size: parseInt(e.target.value, 10),
                                },
                              }))
                            }
                            className="h-1.5 w-32 accent-foreground"
                          />
                          <span className="w-10 text-right font-mono text-xs text-foreground">
                            {draft.editor.font_size}px
                          </span>
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Tab Size"
                        description="Number of spaces inserted per indentation level."
                      >
                        <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                          {[2, 4, 8].map((size) => (
                            <button
                              key={size}
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  editor: { ...prev.editor, tab_size: size },
                                }))
                              }
                              className={cn(
                                "rounded px-3 py-1 font-mono text-xs transition-colors",
                                draft.editor.tab_size === size
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {size}
                            </button>
                          ))}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Word Wrap"
                        description="Wrap long lines inside the editor viewport instead of horizontal scrolling."
                      >
                        <ToggleSwitch
                          checked={draft.editor.word_wrap}
                          ariaLabel="Word Wrap"
                          onChange={(next) =>
                            setDraft((prev) => ({
                              ...prev,
                              editor: { ...prev.editor, word_wrap: next },
                            }))
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        title="Show Line Numbers"
                        description="Display the line number gutter on the left side of the editor."
                      >
                        <ToggleSwitch
                          checked={draft.editor.show_line_numbers}
                          ariaLabel="Show Line Numbers"
                          onChange={(next) =>
                            setDraft((prev) => ({
                              ...prev,
                              editor: {
                                ...prev.editor,
                                show_line_numbers: next,
                              },
                            }))
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        title="Background Auto-Save"
                        description="Silently save modified files on an interval so work is never lost."
                      >
                        <div className="flex items-center gap-3">
                          {draft.editor.auto_save_background && (
                            <div className="flex items-center gap-1.5">
                              <Input
                                type="number"
                                min={0.25}
                                step={0.25}
                                aria-label="Auto-Save Interval Minutes"
                                value={draft.editor.auto_save_interval_minutes}
                                onChange={(e) =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    editor: {
                                      ...prev.editor,
                                      auto_save_interval_minutes:
                                        parseFloat(e.target.value) || 0,
                                    },
                                  }))
                                }
                                className="h-7 w-16 font-mono text-xs"
                              />
                              <span className="text-[11px] text-muted-foreground">
                                min
                              </span>
                            </div>
                          )}
                          <ToggleSwitch
                            checked={draft.editor.auto_save_background}
                            ariaLabel="Background Auto-Save"
                            onChange={(next) =>
                              setDraft((prev) => ({
                                ...prev,
                                editor: {
                                  ...prev.editor,
                                  auto_save_background: next,
                                },
                              }))
                            }
                          />
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Mentor Chat Language"
                        description="Preferred response language for the AI Mentor."
                      >
                        <select
                          aria-label="Chat Language"
                          value={draft.editor.chat_language}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              editor: {
                                ...prev.editor,
                                chat_language: e.target.value,
                              },
                            }))
                          }
                          className="h-8 w-40 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          <option value="auto">Auto (Match User)</option>
                          <option value="en">English</option>
                          <option value="ar">العربية (Arabic)</option>
                        </select>
                      </SettingRow>

                      <SettingRow
                        title="To-Do Titles Language"
                        description="Language used when generating atomic study tasks."
                      >
                        <select
                          aria-label="To-Do Titles Language"
                          value={draft.editor.todo_titles_language}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              editor: {
                                ...prev.editor,
                                todo_titles_language: e.target.value,
                              },
                            }))
                          }
                          className="h-8 w-40 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          <option value="en">English</option>
                          <option value="ar">العربية (Arabic)</option>
                        </select>
                      </SettingRow>
                    </div>
                  </div>
                )}

                {/* SECTION 3: TERMINAL & RUN */}
                {activeSection === "terminal" && (
                  <div className="space-y-5">
                    <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
                      <SettingRow
                        title="Terminal Position"
                        description="Where the integrated xterm.js panel docks inside the workspace."
                      >
                        <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                          {(["bottom", "right", "left"] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  terminal: { ...prev.terminal, position: pos },
                                }))
                              }
                              className={cn(
                                "rounded px-3 py-1 text-xs capitalize transition-colors",
                                draft.terminal.position === pos
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {pos}
                            </button>
                          ))}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Default Shell"
                        description="Use 'auto' to pick PowerShell on Windows or your login shell on Unix."
                      >
                        <Input
                          aria-label="Default Shell"
                          value={draft.terminal.shell}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              terminal: {
                                ...prev.terminal,
                                shell: e.target.value,
                              },
                            }))
                          }
                          placeholder="auto"
                          className="h-8 w-44 font-mono text-xs"
                        />
                      </SettingRow>

                      <SettingRow
                        title="Default Run Mode"
                        description="Run either the active file or the full project command when clicking Run."
                      >
                        <div className="inline-flex rounded-md border border-border bg-background p-0.5">
                          {(["file", "project"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() =>
                                setDraft((prev) => ({
                                  ...prev,
                                  run: { ...prev.run, default_mode: mode },
                                }))
                              }
                              className={cn(
                                "rounded px-3 py-1 text-xs capitalize transition-colors",
                                draft.run.default_mode === mode
                                  ? "bg-accent font-medium text-foreground"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </SettingRow>

                      <SettingRow
                        title="Project Run Command"
                        description="Command executed in Project mode (e.g. npm run dev, cargo run)."
                      >
                        <Input
                          aria-label="Project Run Command"
                          value={draft.run.project_command}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              run: {
                                ...prev.run,
                                project_command: e.target.value,
                              },
                            }))
                          }
                          placeholder="e.g. cargo run"
                          className="h-8 w-full max-w-[240px] font-mono text-xs sm:w-60"
                        />
                      </SettingRow>
                    </div>

                    {/* Per-Extension File Commands */}
                    <div>
                      <h4 className="mb-2 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                        File Run Commands
                      </h4>
                      <div className="rounded-lg border border-border bg-card/50 p-3 space-y-2">
                        {Object.entries(draft.run.file_commands).map(
                          ([ext, cmd]) => (
                            <div
                              key={ext}
                              className="flex items-center gap-2"
                            >
                              <span className="w-16 shrink-0 rounded border border-border bg-background px-2 py-1 text-center font-mono text-xs text-foreground">
                                {ext}
                              </span>
                              <Input
                                aria-label={`Run command for ${ext}`}
                                value={cmd}
                                onChange={(e) =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    run: {
                                      ...prev.run,
                                      file_commands: {
                                        ...prev.run.file_commands,
                                        [ext]: e.target.value,
                                      },
                                    },
                                  }))
                                }
                                className="h-7 flex-1 font-mono text-xs"
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Remove ${ext}`}
                                onClick={() =>
                                  setDraft((prev) => {
                                    const next = { ...prev.run.file_commands };
                                    delete next[ext];
                                    return {
                                      ...prev,
                                      run: {
                                        ...prev.run,
                                        file_commands: next,
                                      },
                                    };
                                  })
                                }
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )
                        )}

                        <div className="flex items-center gap-2 border-t border-border/60 pt-2.5">
                          <Input
                            value={newExtKey}
                            onChange={(e) => setNewExtKey(e.target.value)}
                            placeholder=".ts"
                            className="h-7 w-16 font-mono text-xs"
                          />
                          <Input
                            value={newExtCmd}
                            onChange={(e) => setNewExtCmd(e.target.value)}
                            placeholder='npx tsx "${file}"'
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addFileCommand();
                              }
                            }}
                            className="h-7 flex-1 font-mono text-xs"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={addFileCommand}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION 4: EXTENSIONS & SECURITY */}
                {activeSection === "extensions" && (
                  <div className="space-y-5">
                    <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
                      <SettingRow
                        title="Auto-Add Toolchains to User PATH"
                        description="Automatically expose installed portable compilers inside the integrated terminal."
                      >
                        <ToggleSwitch
                          checked={draft.extensions.auto_add_user_path}
                          ariaLabel="Auto-Add Toolchains to User PATH"
                          onChange={(next) =>
                            setDraft((prev) => ({
                              ...prev,
                              extensions: {
                                ...prev.extensions,
                                auto_add_user_path: next,
                              },
                            }))
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        title="Custom Registry URL"
                        description="Optional override for the Zero-Trust buz-extensions index.json URL."
                      >
                        <Input
                          aria-label="Custom Registry URL"
                          value={draft.extensions.registry_url}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              extensions: {
                                ...prev.extensions,
                                registry_url: e.target.value,
                              },
                            }))
                          }
                          placeholder="Default official registry"
                          className="h-8 w-full max-w-[256px] font-mono text-xs sm:w-64"
                        />
                      </SettingRow>
                    </div>

                    <div>
                      <h4 className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                        Trusted Download Hosts (Zero-Trust Allowlist)
                      </h4>
                      <p className="mb-2.5 text-[11px] text-muted-foreground">
                        Buz IDE refuses to download toolchains from any domain not listed here.
                      </p>
                      <div className="rounded-lg border border-border bg-card/50 p-3 space-y-3">
                        <div className="flex flex-wrap gap-1.5">
                          {draft.extensions.trusted_hosts.map((host) => (
                            <span
                              key={host}
                              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground"
                            >
                              <span>{host}</span>
                              <button
                                type="button"
                                aria-label={`Remove host ${host}`}
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    extensions: {
                                      ...prev.extensions,
                                      trusted_hosts:
                                        prev.extensions.trusted_hosts.filter(
                                          (h) => h !== host
                                        ),
                                    },
                                  }))
                                }
                                className="text-muted-foreground hover:text-destructive"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
                            value={newHost}
                            onChange={(e) => setNewHost(e.target.value)}
                            placeholder="Add trusted hostname (e.g. nodejs.org)"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addTrustedHost();
                              }
                            }}
                            className="h-8 flex-1 font-mono text-xs"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={addTrustedHost}
                            className="h-8 gap-1 px-2.5 text-xs"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add Host</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* SECTION 5: WORKSPACE & APP */}
                {activeSection === "workspace" && (
                  <div className="space-y-5">
                    <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
                      <SettingRow
                        title="Respect .gitignore"
                        description="Hide gitignored files and build artifacts from the Explorer and Mentor context."
                      >
                        <ToggleSwitch
                          checked={draft.workspace.respect_gitignore}
                          ariaLabel="Respect .gitignore"
                          onChange={(next) =>
                            setDraft((prev) => ({
                              ...prev,
                              workspace: {
                                ...prev.workspace,
                                respect_gitignore: next,
                              },
                            }))
                          }
                        />
                      </SettingRow>

                      <SettingRow
                        title="Application Updates"
                        description={
                          updateStatus === "available" && updateInfo
                            ? `Version ${updateInfo.version} is available.`
                            : updateStatus === "up_to_date"
                              ? "You are running the latest version of Buz IDE."
                              : "Checks silently on startup via signed release manifests."
                        }
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={updateStatus === "checking"}
                          onClick={() => void checkManually()}
                          className="h-8 gap-1.5 px-3 text-xs"
                        >
                          {updateStatus === "checking" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" />
                          )}
                          <span>Check for Updates</span>
                        </Button>
                      </SettingRow>
                    </div>

                    <div>
                      <h4 className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                        Ignored Folder &amp; File Patterns
                      </h4>
                      <p className="mb-2.5 text-[11px] text-muted-foreground">
                        Directories and files always excluded from the Explorer tree.
                      </p>
                      <div className="rounded-lg border border-border bg-card/50 p-3 space-y-3">
                        <div className="flex flex-wrap gap-1.5">
                          {draft.workspace.ignore_patterns.map((pat) => (
                            <span
                              key={pat}
                              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 font-mono text-[11px] text-foreground"
                            >
                              <span>{pat}</span>
                              <button
                                type="button"
                                aria-label={`Remove pattern ${pat}`}
                                onClick={() =>
                                  setDraft((prev) => ({
                                    ...prev,
                                    workspace: {
                                      ...prev.workspace,
                                      ignore_patterns:
                                        prev.workspace.ignore_patterns.filter(
                                          (p) => p !== pat
                                        ),
                                    },
                                  }))
                                }
                                className="text-muted-foreground hover:text-destructive"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
                            value={newIgnorePattern}
                            onChange={(e) =>
                              setNewIgnorePattern(e.target.value)
                            }
                            placeholder="Add ignore pattern (e.g. .venv, coverage)"
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addIgnorePattern();
                              }
                            }}
                            className="h-8 flex-1 font-mono text-xs"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={addIgnorePattern}
                            className="h-8 gap-1 px-2.5 text-xs"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>Add Pattern</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Bottom Footer (Explicit Save / Cancel) */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border bg-background/95 px-5 py-3">
          {confirmDiscard ? (
            <div className="flex w-full items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-xs text-amber-300">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>You have unsaved changes. Discard them?</span>
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setConfirmDiscard(false)}
                >
                  Keep Editing
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  data-testid="settings-confirm-discard"
                  className="h-8 text-xs"
                  onClick={handleCancel}
                >
                  Discard Changes
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetSection}
                  className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Reset Section</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetAll}
                  className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Reset All
                </Button>

                {saveError ? (
                  <span
                    role="alert"
                    className="truncate text-xs text-destructive"
                  >
                    {saveError}
                  </span>
                ) : isDirty ? (
                  <span
                    data-testid="settings-unsaved-badge"
                    className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                    Unsaved changes
                  </span>
                ) : (
                  <span className="truncate text-[11px] text-muted-foreground/70">
                    {activeSection === "mcp"
                      ? "MCP servers save directly to .buz/mcp.json"
                      : "All changes saved"}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="settings-cancel"
                  onClick={handleCancel}
                  className="h-8 px-3.5 text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  data-testid="settings-save"
                  disabled={!isDirty || saving}
                  onClick={() => void handleSave()}
                  className="h-8 gap-1.5 px-4 text-xs"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5" />
                  )}
                  <span>Save Changes</span>
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
