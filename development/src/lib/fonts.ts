export type UiScale = "compact" | "default" | "comfortable";

export const DEFAULT_UI_FONT_PRESET = "Inter + IBM Plex Sans Arabic";
export const DEFAULT_CODE_FONT_PRESET = "JetBrains Mono";

export const UI_FONT_PRESETS = [
  { id: "default", label: "Buz Default (Inter + IBM Plex Arabic)" },
  { id: "system", label: "System Default" },
] as const;

export const CODE_FONT_PRESETS = [
  { id: "JetBrains Mono", label: "JetBrains Mono (Built-in)" },
  { id: "system", label: "System Monospace" },
] as const;

export const UI_SCALE_OPTIONS: { id: UiScale; label: string; rootPx: number }[] = [
  { id: "compact", label: "Compact", rootPx: 15 },
  { id: "default", label: "Default", rootPx: 16.5 },
  { id: "comfortable", label: "Comfortable", rootPx: 18 },
];

function quoteFontName(name: string): string {
  const cleaned = name.trim().replace(/^["']|["']$/g, "");
  if (!cleaned) return "";
  return cleaned.includes(" ") ? `"${cleaned}"` : cleaned;
}

export function resolveUiFontStack(uiFontFamily?: string): string {
  const val = (uiFontFamily ?? "default").trim();
  const bundled =
    '"Inter", "IBM Plex Sans Arabic", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  if (!val || val.toLowerCase() === "default") {
    return bundled;
  }
  if (val.toLowerCase() === "system") {
    return 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif';
  }
  return `${quoteFontName(val)}, ${bundled}`;
}

export function resolveCodeFontStack(codeFontFamily?: string): string {
  const val = (codeFontFamily ?? DEFAULT_CODE_FONT_PRESET).trim();
  const bundled =
    '"JetBrains Mono", "IBM Plex Sans Arabic", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';
  if (!val || val.toLowerCase() === "jetbrains mono" || val.toLowerCase() === "default") {
    return bundled;
  }
  if (val.toLowerCase() === "system") {
    return 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';
  }
  return `${quoteFontName(val)}, ${bundled}`;
}

export function resolveUiScaleRootPx(scale?: string): number {
  const match = UI_SCALE_OPTIONS.find((opt) => opt.id === scale);
  return match ? match.rootPx : 16.5;
}


export const UI_ZOOM_MIN = 0.8;
export const UI_ZOOM_MAX = 1.5;
export const UI_ZOOM_DEFAULT = 1.0;
export const UI_ZOOM_STEP = 0.1;

export function clampUiZoom(zoom: number | undefined): number {
  if (typeof zoom !== "number" || Number.isNaN(zoom)) return UI_ZOOM_DEFAULT;
  const rounded = Math.round(zoom * 10) / 10;
  return Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, rounded));
}

/**
 * Applies native OS WebView zoom (WebKitGTK / WebView2 / WKWebView) via Tauri v2 `setZoom`.
 * Scales all chrome, icons, text, modals, and canvas widgets proportionally without breaking coordinates.
 */
export async function applyUiZoom(zoom: number | undefined): Promise<number> {
  const clamped = clampUiZoom(zoom);
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    try {
      const { getCurrentWebview } = await import("@tauri-apps/api/webview");
      await getCurrentWebview().setZoom(clamped);
    } catch {
      // Ignore if running in an environment where webview zoom permission is unavailable
    }
  }
  return clamped;
}
