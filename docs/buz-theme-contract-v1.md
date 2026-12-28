# Buz Theme Contract v1.0

Official reference specification for authoring, validating, and hot-reloading themes in **Buz IDE** (used by Built-in Themes, Theme Extensions, and Creator Mode).

## 1. Design Guarantee

Every UI surface, modal, popover, editor pane, syntax token, scrollbar, and terminal in Buz IDE is bound exclusively to the semantic CSS custom properties defined in this contract. Hardcoded utility colors (`bg-zinc-*`, `text-zinc-*`, `border-zinc-*`, raw `#09090b`) are forbidden in UI components so that switching between any Dark or Light theme re-skins 100% of the IDE atomically without reload.

## 2. Manifest Schema (`schemaVersion: "1.0"`)

```json
{
  "schemaVersion": "1.0",
  "id": "my-custom-theme",
  "name": "My Custom Theme",
  "description": "Short human-readable summary.",
  "author": "Author Name",
  "appearance": "dark",
  "colors": {
    "background": "#0b1120",
    "foreground": "#f1f5f9",
    "primary": "#3b82f6",
    "primaryForeground": "#0b1120",
    "secondary": "#1e293b",
    "secondaryForeground": "#f1f5f9",
    "muted": "#1e293b",
    "mutedForeground": "#94a3b8",
    "accent": "#1e293b",
    "accentForeground": "#f8fafc",
    "destructive": "#991b1b",
    "destructiveForeground": "#f8fafc",
    "border": "#1e293b",
    "input": "#1e293b",
    "ring": "#3b82f6"
  },
  "syntax": {
    "comment": "#8b949e",
    "keyword": "#7dd3fc",
    "operator": "#7dd3fc",
    "function": "#c4b5fd",
    "string": "#86efac",
    "number": "#79c0ff",
    "property": "#79c0ff",
    "type": "#fbbf24",
    "variable": "#e6edf3",
    "punctuation": "#c9d1d9",
    "tag": "#7ee787",
    "inserted": "#7ee787",
    "deleted": "#ffa198",
    "invalid": "#ffa198"
  },
  "terminal": {
    "background": "#0b1120",
    "foreground": "#f1f5f9",
    "cursor": "#60a5fa",
    "selectionBackground": "#1e3a5f"
  },
  "layout": {
    "radius": "0.5rem"
  }
}
```

## 3. Token Reference

### Required `colors` (HSL triplet `"H S% L%"` or Hex `"#RRGGBB"`)
| Token | CSS Variable | Role |
|---|---|---|
| `background` | `--background` | Primary application canvas |
| `foreground` | `--foreground` | Primary readable text |
| `primary` / `primaryForeground` | `--primary` / `--primary-foreground` | Primary action buttons & focus accents |
| `secondary` / `secondaryForeground` | `--secondary` / `--secondary-foreground` | Secondary surfaces, badges, subtle fills |
| `muted` / `mutedForeground` | `--muted` / `--muted-foreground` | De-emphasized surfaces and helper copy |
| `border` | `--border` | Panel dividers and hairlines |

### Optional Derived `colors` (auto-derived if omitted)
`card`, `cardForeground`, `popover`, `popoverForeground`, `accent`, `accentForeground`, `destructive`, `destructiveForeground`, `input`, `ring`, `scrollbarThumb`, `scrollbarThumbHover`, `editorBg`, `editorFg`, `editorGutterBg`, `editorGutterFg`, `editorActiveLine`, `editorSelection`, `editorCursor`.

### CodeMirror 6 Syntax Tokens (`--buz-syn-*`)
`comment`, `keyword`, `operator`, `function`, `string`, `number`, `property`, `type`, `variable`, `punctuation`, `tag`, `inserted`, `deleted`, `invalid`.

### Terminal Tokens (`xterm.js`)
`background`, `foreground`, `cursor`, `selectionBackground` (6-digit `#RRGGBB` hex).

### Layout Tokens
- `layout.radius` (`--radius`): Safe CSS length in `rem` or `px` (e.g. `0`, `0.25rem`, `0.5rem`, `0.75rem`).

## 4. Safety & Atomic Hot-Reload Rules

1. **ID Validation**: `^[a-z0-9][a-z0-9_-]{0,63}$` (blocks path traversal and injection).
2. **WCAG Contrast Guard**: `background` vs. `foreground` must have a relative luminance contrast ratio **≥ 4.5:1**. Broken low-contrast manifests are rejected before touching the DOM.
3. **Atomic DOM Swap & Rollback**: `applyThemeToDomAtomic()` snapshots current CSS variables before applying and restores them automatically if an error occurs.
4. **Isolated Persistence**: Stored in `~/.buz-ide/themes.json` via temp-file + atomic rename, completely separate from `config.json`.
