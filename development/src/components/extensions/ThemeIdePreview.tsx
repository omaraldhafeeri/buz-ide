import type { BuzThemeManifest } from "@/lib/themeContract";

interface ThemeIdePreviewProps {
  theme: BuzThemeManifest;
}

/**
 * Renders a pixel-accurate miniature Buz IDE studio preview styled directly with
 * the theme's exact UI, syntax, and terminal color tokens from `contributes.themes`.
 */
export function ThemeIdePreview({ theme }: ThemeIdePreviewProps) {
  const { colors, syntax, terminal } = theme;

  return (
    <div
      data-testid={`theme-ide-preview-${theme.id}`}
      className="space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          Buz IDE Live Preview
        </h2>
        <span className="font-mono text-[10.5px] text-muted-foreground">
          {theme.name} · {theme.appearance}
        </span>
      </div>

      {/* Miniature Buz IDE Shell */}
      <div
        className="overflow-hidden rounded-lg border shadow-sm select-none"
        style={{
          backgroundColor: colors.background,
          borderColor: colors.border,
          color: colors.foreground,
        }}
      >
        {/* Titlebar */}
        <div
          className="flex items-center justify-between border-b px-3 py-1.5 text-[10.5px]"
          style={{
            backgroundColor: colors.card,
            borderColor: colors.border,
            color: colors.mutedForeground,
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colors.destructive }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: syntax.type }} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: syntax.string }} />
            <span className="ml-2 font-medium" style={{ color: colors.foreground }}>
              Buz IDE — workspace
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="rounded px-2 py-0.5 text-[10px] font-semibold"
              style={{
                backgroundColor: colors.primary,
                color: colors.primaryForeground,
              }}
            >
              Run
            </span>
          </div>
        </div>

        {/* Main Studio Body: Sidebar + Editor + Terminal */}
        <div className="grid grid-cols-1 sm:grid-cols-[126px_1fr]">
          {/* File Explorer Sidebar */}
          <div
            className="hidden border-r p-2 text-[10.5px] sm:block"
            style={{
              backgroundColor: colors.card,
              borderColor: colors.border,
              color: colors.mutedForeground,
            }}
          >
            <div
              className="mb-1.5 px-1.5 text-[9.5px] font-semibold uppercase tracking-wider"
              style={{ color: colors.mutedForeground }}
            >
              Explorer
            </div>
            <div className="space-y-0.5 font-mono text-[10px]">
              <div className="px-1.5 py-0.5">src/</div>
              <div
                className="rounded px-2.5 py-0.5 font-medium"
                style={{
                  backgroundColor: colors.secondary,
                  color: colors.foreground,
                }}
              >
                main.ts
              </div>
              <div className="px-2.5 py-0.5">theme.json</div>
              <div className="px-2.5 py-0.5">README.md</div>
            </div>
          </div>

          {/* Right Pane: Editor Tabs + CodeMirror + Integrated Terminal */}
          <div className="flex min-w-0 flex-col">
            {/* Editor Tab Bar */}
            <div
              className="flex items-center border-b text-[10px]"
              style={{
                backgroundColor: colors.card,
                borderColor: colors.border,
              }}
            >
              <div
                className="border-r px-3 py-1 font-mono font-medium"
                style={{
                  backgroundColor: colors.editorBg,
                  borderColor: colors.border,
                  color: colors.foreground,
                  borderTop: `2px solid ${colors.primary}`,
                }}
              >
                main.ts
              </div>
              <div
                className="px-3 py-1 font-mono"
                style={{ color: colors.mutedForeground }}
              >
                theme.json
              </div>
            </div>

            {/* CodeMirror 6 Syntax Preview */}
            <div
              className="grid grid-cols-[26px_1fr] py-2 font-mono text-[11px] leading-[1.6]"
              style={{
                backgroundColor: colors.editorBg,
                color: colors.editorFg,
              }}
            >
              {/* Gutter */}
              <div
                className="border-r pr-2 text-right"
                style={{
                  backgroundColor: colors.editorGutterBg,
                  borderColor: colors.border,
                  color: colors.editorGutterFg,
                }}
              >
                <div>1</div>
                <div>2</div>
                <div>3</div>
                <div>4</div>
                <div>5</div>
              </div>

              {/* Code Lines */}
              <div className="overflow-x-auto px-3">
                <div>
                  <span style={{ color: syntax.comment }}>// Zero-Trust Buz IDE Theme Preview</span>
                </div>
                <div>
                  <span style={{ color: syntax.keyword }}>export function</span>{" "}
                  <span style={{ color: syntax.function }}>launchStudio</span>
                  <span style={{ color: syntax.punctuation }}>(</span>
                  <span style={{ color: syntax.variable }}>port</span>
                  <span style={{ color: syntax.operator }}>:</span>{" "}
                  <span style={{ color: syntax.type }}>number</span>
                  <span style={{ color: syntax.punctuation }}>)</span>{" "}
                  <span style={{ color: syntax.punctuation }}>{"{"}</span>
                </div>
                <div
                  className="-mx-3 px-3"
                  style={{ backgroundColor: colors.editorActiveLine }}
                >
                  {"  "}
                  <span style={{ color: syntax.keyword }}>const</span>{" "}
                  <span style={{ color: syntax.variable }}>label</span>{" "}
                  <span style={{ color: syntax.operator }}>=</span>{" "}
                  <span
                    className="rounded-sm px-0.5"
                    style={{
                      backgroundColor: colors.editorSelection,
                      color: syntax.string,
                    }}
                  >
                    "{theme.name}"
                  </span>
                  <span
                    className="ml-0.5 inline-block h-3 w-[1.5px] align-middle"
                    style={{ backgroundColor: colors.editorCursor }}
                  />
                </div>
                <div>
                  {"  "}
                  <span style={{ color: syntax.keyword }}>return</span>{" "}
                  <span style={{ color: syntax.punctuation }}>{"{"}</span>{" "}
                  <span style={{ color: syntax.property }}>ready</span>
                  <span style={{ color: syntax.operator }}>:</span>{" "}
                  <span style={{ color: syntax.number }}>200</span>
                  <span style={{ color: syntax.punctuation }}>,</span>{" "}
                  <span style={{ color: syntax.property }}>port</span>{" "}
                  <span style={{ color: syntax.punctuation }}>{"}"};</span>
                </div>
                <div>
                  <span style={{ color: syntax.punctuation }}>{"}"}</span>
                </div>
              </div>
            </div>

            {/* Integrated Terminal Strip */}
            <div
              className="border-t px-3 py-1.5 font-mono text-[10px]"
              style={{
                backgroundColor: terminal.background,
                borderColor: colors.border,
                color: terminal.foreground,
              }}
            >
              <span style={{ color: syntax.string }}>➜</span>{" "}
              <span style={{ color: syntax.function }}>buz-project</span>{" "}
              <span>buz run main.ts</span>{" "}
              <span style={{ color: colors.mutedForeground }}>— ready in 18ms</span>
            </div>
          </div>
        </div>
      </div>

      {/* Compact Authentic Palette Swatches */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {[
          { label: "Background", hex: colors.background },
          { label: "Primary", hex: colors.primary },
          { label: "Keyword", hex: syntax.keyword },
          { label: "Function", hex: syntax.function },
          { label: "String", hex: syntax.string },
          { label: "Accent", hex: colors.destructive },
        ].map((sw) => (
          <div
            key={sw.label}
            className="flex items-center gap-1.5 rounded border border-border/60 bg-secondary/30 px-2 py-0.5 text-[10px]"
          >
            <span
              className="h-2.5 w-2.5 rounded-sm border border-white/15"
              style={{ backgroundColor: sw.hex }}
            />
            <span className="text-muted-foreground">{sw.label}</span>
            <span className="font-mono text-foreground/85">{sw.hex}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
