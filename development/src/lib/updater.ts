import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/config";

export interface UpdateInfo {
  available: boolean;
  current_version: string;
  version: string | null;
  notes: string | null;
  pub_date: string | null;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "installing" | "ready";
  downloaded: number;
  total: number | null;
  percent: number | null;
}

export interface LaunchTarget {
  kind: "folder" | "file";
  path: string;
}

export async function getLaunchTarget(): Promise<LaunchTarget | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<LaunchTarget | null>("get_launch_target");
  } catch {
    return null;
  }
}

export async function checkForAppUpdate(): Promise<UpdateInfo> {
  if (!isTauriRuntime()) {
    return {
      available: false,
      current_version: "0.1.0",
      version: null,
      notes: null,
      pub_date: null,
    };
  }
  return invoke<UpdateInfo>("updater_check");
}

export async function installAppUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("updater_install");
}

export async function onUpdateProgress(
  callback: (event: UpdateProgressEvent) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<UpdateProgressEvent>("updater://progress", (evt) => {
    callback(evt.payload);
  });
}

export function formatUpdateBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}
