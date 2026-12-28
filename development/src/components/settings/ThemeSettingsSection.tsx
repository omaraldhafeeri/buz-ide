import { useState } from "react";
import {
  AlertCircle,
  Check,
  Code2,
  Moon,
  Palette,
  RotateCcw,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  BUZ_THEME_CONTRACT_VERSION,
  BuzThemeManifest,
  DEFAULT_THEME_ID,
} from "@/lib/themeContract";
import { useThemeStore } from "@/store/themeStore";
import { cn } from "@/lib/utils";

const SAMPLE_CUSTOM_THEME_JSON = JSON.stringify(
  {
    schemaVersion: "1.0",
    id: "nordic-frost",
    name: "Nordic Frost",
    description: "Cool Arctic slate theme created with Buz Theme Contract v1.0.",
    author: "Custom",
    appearance: "dark",
    colors: {
      background: "#121821",
      foreground: "#e8eef7",
      primary: "#38bdf8",
      primaryForeground: "#0b1220",
      secondary: "#1c2635",
      secondaryForeground: "#e8eef7",
      muted: "#1a2332",
      mutedForeground: "#94a3b8",
      accent: "#243247",
      accentForeground: "#f8fafc",
      border: "#253347",
    },
    layout: {
      radius: "0.5rem",
    },
  },
  null,
  2
);

function ThemeCard({
  theme,
  active,
  onSelect,
  onDelete,
}: {
  theme: BuzThemeManifest;
  active: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}) {
  return (
    <div
      data-testid={`theme-card-${theme.id}`}
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-2.5 rounded-lg border p-3 text-left transition-colors",
        active
          ? "border-primary bg-accent/50 ring-1 ring-primary/40"
          : "border-border bg-card/50 hover:bg-secondary/60"
      )}
    >
      {/* Swatch bar */}
      <div className="flex h-7 w-full overflow-hidden rounded-md border border-border/80">
        <div
          className="flex-1"
          style={{ backgroundColor: `hsl(${theme.colors.background})` }}
          title="Background"
        />
        <div
          className="w-8"
          style={{ backgroundColor: `hsl(${theme.colors.secondary})` }}
          title="Secondary Surface"
        />
        <div
          className="w-7"
          style={{ backgroundColor: `hsl(${theme.colors.primary})` }}
          title="Primary Accent"
        />
        <div
          className="w-6"
          style={{ backgroundColor: theme.syntax.keyword }}
          title="Syntax Keyword"
        />
      </div>

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {theme.name}
            </span>
            {active && (
              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                <Check className="h-2.5 w-2.5" />
              </span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
            {theme.description}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Badge variant="outline" className="h-5 gap-1 px-1.5 text-[10px]">
            {theme.appearance === "dark" ? (
              <Moon className="h-2.5 w-2.5" />
            ) : (
              <Sun className="h-2.5 w-2.5" />
            )}
            {theme.appearance === "dark" ? "Dark" : "Light"}
          </Badge>
          {!theme.builtin && onDelete && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid={`theme-delete-${theme.id}`}
              className="h-5 w-5 text-muted-foreground hover:text-destructive"
              title={`Delete ${theme.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
            >
              <Trash2 className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ThemeSettingsSection() {
  const {
    activeThemeId,
    activeTheme,
    lastError,
    getAllThemes,
    setActiveTheme,
    installCustomTheme,
    deleteCustomTheme,
    resetToDefaultTheme,
    clearError,
  } = useThemeStore();

  const [jsonInput, setJsonInput] = useState("");
  const [importStatus, setImportStatus] = useState<{
    kind: "ok" | "error";
    message: string;
  } | null>(null);

  const allThemes = getAllThemes();

  const handleImport = async () => {
    setImportStatus(null);
    clearError();
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      setImportStatus({
        kind: "error",
        message: "Paste a valid Buz Theme Contract v1.0 JSON manifest first.",
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      setImportStatus({
        kind: "error",
        message: `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const res = await installCustomTheme(parsed, true);
    if (!res.ok) {
      setImportStatus({
        kind: "error",
        message: (res.errors ?? ["Theme validation failed."]).join(" "),
      });
      return;
    }

    setImportStatus({
      kind: "ok",
      message: `Applied "${res.theme?.name}" atomically and saved to ~/.buz-ide/themes.json.`,
    });
  };

  return (
    <div className="space-y-5" data-testid="appearance-theme-section">
      {/* Header status strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card/50 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-secondary">
            <Palette className="h-4 w-4 text-foreground" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-foreground">
                Active Theme: {activeTheme.name}
              </span>
              <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                Contract v{BUZ_THEME_CONTRACT_VERSION}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Atomic hot-reload updates UI chrome, CodeMirror 6 syntax, and xterm.js instantly with WCAG 4.5:1 contrast safety.
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="theme-reset-default"
          disabled={activeThemeId === DEFAULT_THEME_ID}
          onClick={() => void resetToDefaultTheme()}
          className="h-7 gap-1.5 text-xs"
        >
          <RotateCcw className="h-3 w-3" />
          Reset Default
        </Button>
      </div>

      {lastError && (
        <div
          data-testid="theme-store-error"
          className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{lastError}</span>
        </div>
      )}

      {/* Theme gallery */}
      <div>
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Built-in & Installed Themes ({allThemes.length})
        </h3>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {allThemes.map((theme) => (
            <ThemeCard
              key={theme.id}
              theme={theme}
              active={theme.id === activeThemeId}
              onSelect={() => void setActiveTheme(theme.id)}
              onDelete={
                !theme.builtin
                  ? () => void deleteCustomTheme(theme.id)
                  : undefined
              }
            />
          ))}
        </div>
      </div>

      {/* Custom JSON Manifest Importer */}
      <div className="rounded-lg border border-border bg-card/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-muted-foreground" />
            <div>
              <div className="text-xs font-semibold text-foreground">
                Import Custom Theme Manifest (JSON)
              </div>
              <p className="text-[11px] text-muted-foreground">
                Paste any Buz Theme Contract v1.0 JSON (supports hex or HSL). Invalid or low-contrast themes are blocked safely.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="theme-load-sample"
            onClick={() => {
              setJsonInput(SAMPLE_CUSTOM_THEME_JSON);
              setImportStatus(null);
            }}
            className="h-7 text-[11px]"
          >
            Load Sample
          </Button>
        </div>

        <textarea
          data-testid="theme-json-input"
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          rows={7}
          spellCheck={false}
          placeholder='{"schemaVersion": "1.0", "id": "my-theme", "name": "My Theme", "appearance": "dark", "colors": { ... }}'
          className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-[11px] leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:ring-1 focus:ring-ring"
        />

        {importStatus && (
          <div
            data-testid="theme-import-status"
            className={cn(
              "rounded-md border px-3 py-2 text-xs",
              importStatus.kind === "ok"
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400"
            )}
          >
            {importStatus.message}
          </div>
        )}

        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            data-testid="theme-import-apply"
            onClick={() => void handleImport()}
            className="h-7 gap-1.5 text-xs"
          >
            <Upload className="h-3 w-3" />
            Validate & Apply Theme
          </Button>
        </div>
      </div>
    </div>
  );
}
