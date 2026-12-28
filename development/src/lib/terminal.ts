import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/config";

export interface PtyOutputPayload {
  sessionId: string;
  data: string;
}

export async function ptySpawn(
  cwd: string | null,
  cols: number,
  rows: number,
  sessionId?: string
): Promise<string> {
  if (!isTauriRuntime()) return sessionId ?? "term-1";
  return invoke<string>("pty_spawn", {
    sessionId: sessionId ?? null,
    cwd,
    cols,
    rows,
  });
}

export async function ptyWrite(
  data: string,
  sessionId?: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pty_write", { data, sessionId: sessionId ?? null });
}

export async function ptyResize(
  cols: number,
  rows: number,
  sessionId?: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pty_resize", { cols, rows, sessionId: sessionId ?? null });
}

export async function ptyKill(sessionId?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pty_kill", { sessionId: sessionId ?? null });
}

export async function ptySetActive(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pty_set_active", { sessionId });
}

export async function runTarget(
  mode: "file" | "project",
  filePath: string | null
): Promise<string> {
  if (!isTauriRuntime()) {
    return `[preview] run (${mode}): ${filePath ?? "project"}`;
  }
  return invoke<string>("run_target", { mode, filePath });
}

export async function stopRun(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("stop_run");
}

export async function listenPtyOutput(
  handler: (payload: PtyOutputPayload) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<PtyOutputPayload | string>("pty://output", (event) => {
    const raw = event.payload;
    if (typeof raw === "string") {
      handler({ sessionId: "term-1", data: raw });
    } else if (raw && typeof raw.data === "string") {
      handler({
        sessionId: raw.sessionId || "term-1",
        data: raw.data,
      });
    }
  });
}
