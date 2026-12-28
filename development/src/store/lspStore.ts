import { create } from "zustand";
import {
  LspDiagnostic,
  LspServerStatus,
  lspShutdownAll,
  normalizeLspPath,
} from "@/lib/lsp";

interface LspState {
  diagnosticsByPath: Record<string, LspDiagnostic[]>;
  statusByLanguage: Record<string, LspServerStatus>;

  setDiagnostics: (filePath: string, diagnostics: LspDiagnostic[]) => void;
  clearDiagnostics: (filePath: string) => void;
  setServerStatus: (status: LspServerStatus) => void;
  getDiagnosticsForPath: (filePath: string | null) => LspDiagnostic[];
  resetAll: () => Promise<void>;
}

export const useLspStore = create<LspState>((set, get) => ({
  diagnosticsByPath: {},
  statusByLanguage: {},

  setDiagnostics: (filePath, diagnostics) => {
    const key = normalizeLspPath(filePath);
    set((state) => ({
      diagnosticsByPath: {
        ...state.diagnosticsByPath,
        [key]: diagnostics,
      },
    }));
  },

  clearDiagnostics: (filePath) => {
    const key = normalizeLspPath(filePath);
    set((state) => {
      if (!(key in state.diagnosticsByPath)) return state;
      const next = { ...state.diagnosticsByPath };
      delete next[key];
      return { diagnosticsByPath: next };
    });
  },

  setServerStatus: (status) => {
    set((state) => ({
      statusByLanguage: {
        ...state.statusByLanguage,
        [status.languageId]: status,
      },
    }));
  },

  getDiagnosticsForPath: (filePath) => {
    if (!filePath) return [];
    return get().diagnosticsByPath[normalizeLspPath(filePath)] ?? [];
  },

  resetAll: async () => {
    set({ diagnosticsByPath: {}, statusByLanguage: {} });
    try {
      await lspShutdownAll();
    } catch {
      // Ignore shutdown errors when no servers are running
    }
  },
}));
