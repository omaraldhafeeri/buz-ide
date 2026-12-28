import { invoke } from "@tauri-apps/api/core";

export interface LivePreviewInfo {
  port: number;
  baseUrl: string;
  url: string;
}

export function isHtmlFilePath(pathOrName: string | null | undefined): boolean {
  if (!pathOrName) return false;
  const lower = pathOrName.toLowerCase();
  return lower.endsWith(".html") || lower.endsWith(".htm");
}

export async function startLivePreviewServer(
  initialFile?: string | null
): Promise<LivePreviewInfo> {
  return invoke<LivePreviewInfo>("preview_start", {
    initialFile: initialFile ?? null,
  });
}

export async function stopLivePreviewServer(): Promise<void> {
  return invoke<void>("preview_stop");
}

export async function notifyLivePreviewChange(path: string): Promise<void> {
  return invoke<void>("preview_notify_change", { path });
}

export async function openExternalPreviewUrl(url: string): Promise<void> {
  return invoke<void>("open_external_url", { url });
}
