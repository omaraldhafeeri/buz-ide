/**
 * Buz Theme Contract v1.0
 *
 * Canonical schema, WCAG contrast guard, built-in theme library, and
 * atomic DOM hot-reload engine shared by Buz IDE Settings, future
 * Theme Extensions, and Creator Mode (Phase 5).
 */

export const BUZ_THEME_CONTRACT_VERSION = "1.0" as const;
export const DEFAULT_THEME_ID = "buz-dark-zinc" as const;
export const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type ThemeAppearance = "dark" | "light";

/**
 * Core semantic color tokens expressed as space-separated HSL triplets
 * compatible with Tailwind's `hsl(var(--token))` syntax (e.g. `"240 10% 3.9%"`).
 * Authors may also supply `#RRGGBB` / `#RGB` hex in raw JSON; the validator
 * automatically normalizes hex values into HSL triplets.
 */
export interface BuzThemeColors {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  destructiveForeground: string;
  border: string;
  input: string;
  ring: string;
  scrollbarThumb: string;
  scrollbarThumbHover: string;
  editorBg: string;
  editorFg: string;
  editorGutterBg: string;
  editorGutterFg: string;
  editorActiveLine: string;
  editorSelection: string;
  editorCursor: string;
}

export interface BuzThemeSyntax {
  comment: string;
  keyword: string;
  operator: string;
  function: string;
  string: string;
  number: string;
  property: string;
  type: string;
  variable: string;
  punctuation: string;
  tag: string;
  inserted: string;
  deleted: string;
  invalid: string;
}

export interface BuzThemeTerminal {
  background: string;
  foreground: string;
  cursor: string;
  selectionBackground: string;
}

export interface BuzThemeLayout {
  radius: string;
}

export interface BuzThemeManifest {
  schemaVersion: "1.0";
  id: string;
  name: string;
  description: string;
  author?: string;
  appearance: ThemeAppearance;
  builtin?: boolean;
  colors: BuzThemeColors;
  syntax: BuzThemeSyntax;
  terminal: BuzThemeTerminal;
  layout: BuzThemeLayout;
}

export type ThemeValidationResult =
  | { valid: true; theme: BuzThemeManifest; contrastRatio: number }
  | { valid: false; errors: string[] };

const HSL_TRIPLET_RE =
  /^\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\s*$/;
const HEX_6_RE = /^#([0-9a-fA-F]{6})$/;
const HEX_3_RE = /^#([0-9a-fA-F]{3})$/;
const RADIUS_RE = /^(0|(?:0?\.\d+|[1-9]\d*(?:\.\d+)?)(?:rem|px))$/;

export function hexToHslTriplet(hex: string): string | null {
  const trimmed = hex.trim();
  let r = 0;
  let g = 0;
  let b = 0;

  const m6 = HEX_6_RE.exec(trimmed);
  if (m6) {
    const raw = m6[1];
    r = parseInt(raw.slice(0, 2), 16) / 255;
    g = parseInt(raw.slice(2, 4), 16) / 255;
    b = parseInt(raw.slice(4, 6), 16) / 255;
  } else {
    const m3 = HEX_3_RE.exec(trimmed);
    if (!m3) return null;
    const raw = m3[1];
    r = parseInt(raw[0] + raw[0], 16) / 255;
    g = parseInt(raw[1] + raw[1], 16) / 255;
    b = parseInt(raw[2] + raw[2], 16) / 255;
  }

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }

  return `${Math.round(h * 10) / 10} ${Math.round(s * 1000) / 10}% ${Math.round(l * 1000) / 10}%`;
}

export function normalizeColorToHslTriplet(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const hslMatch = HSL_TRIPLET_RE.exec(trimmed);
  if (hslMatch) {
    const h = Number(hslMatch[1]);
    const s = Number(hslMatch[2]);
    const l = Number(hslMatch[3]);
    if (h >= 0 && h <= 360 && s >= 0 && s <= 100 && l >= 0 && l <= 100) {
      return `${h} ${s}% ${l}%`;
    }
    return null;
  }
  return hexToHslTriplet(trimmed);
}

export function hslTripletToRgb(triplet: string): [number, number, number] | null {
  const m = HSL_TRIPLET_RE.exec(triplet);
  if (!m) return null;
  const h = (Number(m[1]) % 360) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;

  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }

  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

export function hslTripletToHex(triplet: string): string {
  const rgb = hslTripletToRgb(triplet);
  if (!rgb) return "#09090b";
  return (
    "#" +
    rgb
      .map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0"))
      .join("")
  );
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function computeHslContrastRatio(hslA: string, hslB: string): number {
  const rgbA = hslTripletToRgb(hslA);
  const rgbB = hslTripletToRgb(hslB);
  if (!rgbA || !rgbB) return 1;
  const lumA = relativeLuminance(rgbA);
  const lumB = relativeLuminance(rgbB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

const DARK_SYNTAX_DEFAULT: BuzThemeSyntax = {
  comment: "#8b949e",
  keyword: "#ff7b72",
  operator: "#ff7b72",
  function: "#d2a8ff",
  string: "#a5d6ff",
  number: "#79c0ff",
  property: "#79c0ff",
  type: "#ffa657",
  variable: "#e6edf3",
  punctuation: "#c9d1d9",
  tag: "#7ee787",
  inserted: "#7ee787",
  deleted: "#f87171",
  invalid: "#f87171",
};

const LIGHT_SYNTAX_DEFAULT: BuzThemeSyntax = {
  comment: "#6e7781",
  keyword: "#cf222e",
  operator: "#cf222e",
  function: "#8250df",
  string: "#0a3069",
  number: "#0550ae",
  property: "#0550ae",
  type: "#953800",
  variable: "#24292f",
  punctuation: "#57606a",
  tag: "#116329",
  inserted: "#116329",
  deleted: "#82071e",
  invalid: "#82071e",
};

export const BUZ_DARK_ZINC_THEME: BuzThemeManifest = {
  schemaVersion: "1.0",
  id: "buz-dark-zinc",
  name: "Buz Dark Zinc",
  description: "Flagship high-contrast Dark Zinc (#09090b) studio theme.",
  author: "Buz IDE",
  appearance: "dark",
  builtin: true,
  colors: {
    background: "240 10% 3.9%",
    foreground: "0 0% 98%",
    card: "240 10% 3.9%",
    cardForeground: "0 0% 98%",
    popover: "240 10% 3.9%",
    popoverForeground: "0 0% 98%",
    primary: "0 0% 98%",
    primaryForeground: "240 5.9% 10%",
    secondary: "240 3.7% 15.9%",
    secondaryForeground: "0 0% 98%",
    muted: "240 3.7% 15.9%",
    mutedForeground: "240 5% 64.9%",
    accent: "240 3.7% 15.9%",
    accentForeground: "0 0% 98%",
    destructive: "0 84% 62%",
    destructiveForeground: "0 0% 98%",
    border: "240 3.7% 15.9%",
    input: "240 3.7% 15.9%",
    ring: "240 4.9% 83.9%",
    scrollbarThumb: "240 3.7% 22%",
    scrollbarThumbHover: "240 3.7% 32%",
    editorBg: "240 10% 3.9%",
    editorFg: "210 29% 92%",
    editorGutterBg: "240 10% 3.9%",
    editorGutterFg: "240 5% 45%",
    editorActiveLine: "240 3.7% 11%",
    editorSelection: "240 3.7% 22%",
    editorCursor: "0 0% 98%",
  },
  syntax: { ...DARK_SYNTAX_DEFAULT },
  terminal: {
    background: "#09090b",
    foreground: "#fafafa",
    cursor: "#fafafa",
    selectionBackground: "#27272a",
  },
  layout: {
    radius: "0.5rem",
  },
};

export const BUZ_LIGHT_ZINC_THEME: BuzThemeManifest = {
  schemaVersion: "1.0",
  id: "buz-light-zinc",
  name: "Buz Light Zinc",
  description: "Crisp high-contrast Light Zinc studio theme matching Buz Dark Zinc.",
  author: "Buz IDE",
  appearance: "light",
  builtin: true,
  colors: {
    background: "0 0% 100%",
    foreground: "240 10% 3.9%",
    card: "240 4.8% 97.5%",
    cardForeground: "240 10% 3.9%",
    popover: "0 0% 100%",
    popoverForeground: "240 10% 3.9%",
    primary: "240 5.9% 10%",
    primaryForeground: "0 0% 98%",
    secondary: "240 4.8% 94%",
    secondaryForeground: "240 5.9% 10%",
    muted: "240 4.8% 95.5%",
    mutedForeground: "240 3.8% 42%",
    accent: "240 4.8% 92%",
    accentForeground: "240 5.9% 10%",
    destructive: "0 74% 46%",
    destructiveForeground: "0 0% 98%",
    border: "240 5.9% 88%",
    input: "240 5.9% 88%",
    ring: "240 5.9% 10%",
    scrollbarThumb: "240 4.8% 82%",
    scrollbarThumbHover: "240 4.8% 68%",
    editorBg: "0 0% 100%",
    editorFg: "240 10% 8%",
    editorGutterBg: "240 4.8% 97.5%",
    editorGutterFg: "240 3.8% 46%",
    editorActiveLine: "240 4.8% 95%",
    editorSelection: "217 91% 88%",
    editorCursor: "240 10% 3.9%",
  },
  syntax: {
    ...LIGHT_SYNTAX_DEFAULT,
    deleted: "#dc2626",
    invalid: "#dc2626",
  },
  terminal: {
    background: "#ffffff",
    foreground: "#09090b",
    cursor: "#09090b",
    selectionBackground: "#dbeafe",
  },
  layout: {
    radius: "0.5rem",
  },
};

export const BUILTIN_THEMES: BuzThemeManifest[] = [
  BUZ_DARK_ZINC_THEME,
  BUZ_LIGHT_ZINC_THEME,
];

export function getBuiltinThemeById(id: string): BuzThemeManifest | undefined {
  return BUILTIN_THEMES.find((t) => t.id === id);
}

/**
 * Validates and normalizes an arbitrary JSON theme manifest against
 * Buz Theme Contract v1.0, including a mandatory WCAG 4.5:1 foreground/background
 * contrast guard so broken themes can never make the IDE unreadable.
 */
export function validateThemeManifest(raw: unknown): ThemeValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, errors: ["Theme manifest must be a JSON object."] };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== BUZ_THEME_CONTRACT_VERSION) {
    errors.push(`schemaVersion must be "${BUZ_THEME_CONTRACT_VERSION}".`);
  }

  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  if (!THEME_ID_PATTERN.test(id)) {
    errors.push(
      "id must be 1–64 chars of lowercase letters, digits, hyphens, or underscores."
    );
  }

  const name = typeof obj.name === "string" ? obj.name.trim() : "";
  if (!name) {
    errors.push("name is required and must be a non-empty string.");
  }

  const appearance = obj.appearance;
  if (appearance !== "dark" && appearance !== "light") {
    errors.push('appearance must be either "dark" or "light".');
  }

  const baseFallback =
    appearance === "light" ? BUZ_LIGHT_ZINC_THEME : BUZ_DARK_ZINC_THEME;

  const rawColors =
    obj.colors && typeof obj.colors === "object" && !Array.isArray(obj.colors)
      ? (obj.colors as Record<string, unknown>)
      : null;

  if (!rawColors) {
    errors.push("colors object is required.");
  }

  const requiredColorKeys: Array<keyof BuzThemeColors> = [
    "background",
    "foreground",
    "primary",
    "secondary",
    "muted",
    "border",
  ];

  const resolvedColors: BuzThemeColors = { ...baseFallback.colors };

  if (rawColors) {
    for (const key of requiredColorKeys) {
      const normalized = normalizeColorToHslTriplet(rawColors[key]);
      if (!normalized) {
        errors.push(
          `colors.${key} is required and must be a valid HSL triplet ("H S% L%") or hex ("#RRGGBB").`
        );
      } else {
        resolvedColors[key] = normalized;
      }
    }

    const allColorKeys = Object.keys(
      baseFallback.colors
    ) as Array<keyof BuzThemeColors>;
    for (const key of allColorKeys) {
      if (requiredColorKeys.includes(key)) continue;
      if (rawColors[key] === undefined) {
        // Smart derived defaults when optional tokens are omitted
        if (key === "card" || key === "popover" || key === "editorBg" || key === "editorGutterBg") {
          resolvedColors[key] = resolvedColors.background;
        } else if (
          key === "cardForeground" ||
          key === "popoverForeground" ||
          key === "editorFg" ||
          key === "editorCursor"
        ) {
          resolvedColors[key] = resolvedColors.foreground;
        } else if (key === "input") {
          resolvedColors[key] = resolvedColors.border;
        }
        continue;
      }
      const normalized = normalizeColorToHslTriplet(rawColors[key]);
      if (!normalized) {
        errors.push(`colors.${key} must be a valid HSL triplet or hex color.`);
      } else {
        resolvedColors[key] = normalized;
      }
    }
  }

  const contrast = computeHslContrastRatio(
    resolvedColors.background,
    resolvedColors.foreground
  );
  if (rawColors && contrast < 4.5) {
    errors.push(
      `Insufficient background/foreground contrast (${contrast}:1). Minimum WCAG AA ratio is 4.5:1.`
    );
  }

  const rawSyntax =
    obj.syntax && typeof obj.syntax === "object" && !Array.isArray(obj.syntax)
      ? (obj.syntax as Record<string, unknown>)
      : {};
  const resolvedSyntax: BuzThemeSyntax = { ...baseFallback.syntax };
  for (const key of Object.keys(baseFallback.syntax) as Array<keyof BuzThemeSyntax>) {
    if (rawSyntax[key] !== undefined) {
      if (typeof rawSyntax[key] !== "string" || !HEX_6_RE.test(rawSyntax[key].trim())) {
        errors.push(`syntax.${key} must be a 6-digit hex color (e.g. "#ff7b72").`);
      } else {
        resolvedSyntax[key] = rawSyntax[key].trim();
      }
    }
  }

  const rawTerminal =
    obj.terminal && typeof obj.terminal === "object" && !Array.isArray(obj.terminal)
      ? (obj.terminal as Record<string, unknown>)
      : {};
  const resolvedTerminal: BuzThemeTerminal = {
    background: hslTripletToHex(resolvedColors.background),
    foreground: hslTripletToHex(resolvedColors.foreground),
    cursor: hslTripletToHex(resolvedColors.editorCursor),
    selectionBackground: hslTripletToHex(resolvedColors.editorSelection),
  };
  for (const key of Object.keys(resolvedTerminal) as Array<keyof BuzThemeTerminal>) {
    if (rawTerminal[key] !== undefined) {
      if (
        typeof rawTerminal[key] !== "string" ||
        !HEX_6_RE.test(rawTerminal[key].trim())
      ) {
        errors.push(`terminal.${key} must be a 6-digit hex color.`);
      } else {
        resolvedTerminal[key] = rawTerminal[key].trim();
      }
    }
  }

  const rawLayout =
    obj.layout && typeof obj.layout === "object" && !Array.isArray(obj.layout)
      ? (obj.layout as Record<string, unknown>)
      : {};
  let radius = baseFallback.layout.radius;
  if (rawLayout.radius !== undefined) {
    if (typeof rawLayout.radius !== "string" || !RADIUS_RE.test(rawLayout.radius.trim())) {
      errors.push('layout.radius must be a safe CSS length in rem or px (e.g. "0.5rem" or "6px").');
    } else {
      radius = rawLayout.radius.trim();
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    contrastRatio: contrast,
    theme: {
      schemaVersion: "1.0",
      id,
      name,
      description:
        typeof obj.description === "string" && obj.description.trim()
          ? obj.description.trim()
          : "Custom Buz IDE theme",
      author:
        typeof obj.author === "string" && obj.author.trim()
          ? obj.author.trim()
          : undefined,
      appearance: appearance as ThemeAppearance,
      builtin: Boolean(obj.builtin),
      colors: resolvedColors,
      syntax: resolvedSyntax,
      terminal: resolvedTerminal,
      layout: { radius },
    },
  };
}

/**
 * Maps a validated BuzThemeManifest to the complete flat CSS custom-property map.
 */
export function themeManifestToCssVars(
  theme: BuzThemeManifest
): Record<string, string> {
  const c = theme.colors;
  const s = theme.syntax;
  return {
    "--background": c.background,
    "--foreground": c.foreground,
    "--card": c.card,
    "--card-foreground": c.cardForeground,
    "--popover": c.popover,
    "--popover-foreground": c.popoverForeground,
    "--primary": c.primary,
    "--primary-foreground": c.primaryForeground,
    "--secondary": c.secondary,
    "--secondary-foreground": c.secondaryForeground,
    "--muted": c.muted,
    "--muted-foreground": c.mutedForeground,
    "--accent": c.accent,
    "--accent-foreground": c.accentForeground,
    "--destructive": c.destructive,
    "--destructive-foreground": c.destructiveForeground,
    "--border": c.border,
    "--input": c.input,
    "--ring": c.ring,
    "--radius": theme.layout.radius,
    "--buz-scrollbar-thumb": c.scrollbarThumb,
    "--buz-scrollbar-thumb-hover": c.scrollbarThumbHover,
    "--buz-editor-bg": c.editorBg,
    "--buz-editor-fg": c.editorFg,
    "--buz-editor-gutter-bg": c.editorGutterBg,
    "--buz-editor-gutter-fg": c.editorGutterFg,
    "--buz-editor-active-line": c.editorActiveLine,
    "--buz-editor-selection": c.editorSelection,
    "--buz-editor-cursor": c.editorCursor,
    "--buz-syn-comment": s.comment,
    "--buz-syn-keyword": s.keyword,
    "--buz-syn-operator": s.operator,
    "--buz-syn-function": s.function,
    "--buz-syn-string": s.string,
    "--buz-syn-number": s.number,
    "--buz-syn-property": s.property,
    "--buz-syn-type": s.type,
    "--buz-syn-variable": s.variable,
    "--buz-syn-punctuation": s.punctuation,
    "--buz-syn-tag": s.tag,
    "--buz-syn-inserted": s.inserted,
    "--buz-syn-deleted": s.deleted,
    "--buz-syn-invalid": s.invalid,
  };
}

/**
 * Atomically applies a validated BuzThemeManifest to `document.documentElement`.
 * Snapshots previous values before mutation and rolls back automatically if
 * any error occurs mid-apply.
 */
export function applyThemeToDomAtomic(theme: BuzThemeManifest): {
  ok: boolean;
  error?: string;
} {
  if (typeof document === "undefined" || !document.documentElement) {
    return { ok: true };
  }

  const root = document.documentElement;
  const vars = themeManifestToCssVars(theme);
  const previousValues = new Map<string, string>();
  const prevColorScheme = root.style.colorScheme;
  const prevThemeAttr = root.getAttribute("data-buz-theme");
  const prevAppearanceAttr = root.getAttribute("data-buz-appearance");

  for (const key of Object.keys(vars)) {
    previousValues.set(key, root.style.getPropertyValue(key));
  }

  try {
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
    root.style.colorScheme = theme.appearance;
    root.setAttribute("data-buz-theme", theme.id);
    root.setAttribute("data-buz-appearance", theme.appearance);
    root.classList.toggle("dark", theme.appearance === "dark");
    root.classList.toggle("light", theme.appearance === "light");
    return { ok: true };
  } catch (err) {
    // Atomic rollback to previous DOM state
    for (const [key, val] of previousValues.entries()) {
      if (val) {
        root.style.setProperty(key, val);
      } else {
        root.style.removeProperty(key);
      }
    }
    root.style.colorScheme = prevColorScheme;
    if (prevThemeAttr) root.setAttribute("data-buz-theme", prevThemeAttr);
    else root.removeAttribute("data-buz-theme");
    if (prevAppearanceAttr) {
      root.setAttribute("data-buz-appearance", prevAppearanceAttr);
    } else {
      root.removeAttribute("data-buz-appearance");
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
