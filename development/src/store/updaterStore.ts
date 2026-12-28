import { create } from "zustand";
import {
  checkForAppUpdate,
  installAppUpdate,
  onUpdateProgress,
  UpdateInfo,
  UpdateProgressEvent,
} from "@/lib/updater";

export type UpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "up_to_date"
  | "error";

interface UpdaterState {
  status: UpdaterStatus;
  updateInfo: UpdateInfo | null;
  progress: UpdateProgressEvent | null;
  error: string | null;
  dismissed: boolean;

  checkSilently: () => Promise<void>;
  checkManually: () => Promise<void>;
  installUpdate: () => Promise<void>;
  dismiss: () => void;
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  status: "idle",
  updateInfo: null,
  progress: null,
  error: null,
  dismissed: false,

  checkSilently: async () => {
    if (get().status === "checking" || get().status === "downloading") return;
    try {
      const info = await checkForAppUpdate();
      if (info.available && info.version) {
        set({
          status: "available",
          updateInfo: info,
          dismissed: false,
          error: null,
        });
      }
    } catch {
      // Silent background check never interrupts the user on offline/dev runs
    }
  },

  checkManually: async () => {
    set({ status: "checking", error: null, dismissed: false });
    try {
      const info = await checkForAppUpdate();
      if (info.available && info.version) {
        set({ status: "available", updateInfo: info, error: null });
      } else {
        set({ status: "up_to_date", updateInfo: info, error: null });
      }
    } catch (err) {
      set({
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  installUpdate: async () => {
    set({
      status: "downloading",
      error: null,
      progress: { stage: "downloading", downloaded: 0, total: null, percent: 0 },
    });
    const unlisten = await onUpdateProgress((evt) => {
      set({
        progress: evt,
        status: evt.stage === "ready" ? "ready" : "downloading",
      });
    });
    try {
      await installAppUpdate();
      set({ status: "ready" });
    } catch (err) {
      set({
        status: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      unlisten();
    }
  },

  dismiss: () => set({ dismissed: true }),
}));
