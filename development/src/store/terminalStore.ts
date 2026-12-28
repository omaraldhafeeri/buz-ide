import { create } from "zustand";

export interface TerminalTab {
  id: string;
  title: string;
  createdAt: number;
}

interface TerminalStoreState {
  tabs: TerminalTab[];
  activeTabId: string;
  nextIndex: number;
  createTab: (title?: string) => TerminalTab;
  setActiveTab: (id: string) => void;
  closeTab: (id: string) => string;
  renameTab: (id: string, title: string) => void;
  resetTabs: () => void;
}

function makeInitialTab(): TerminalTab {
  return {
    id: "term-1",
    title: "Terminal 1",
    createdAt: Date.now(),
  };
}

export const useTerminalStore = create<TerminalStoreState>((set, get) => {
  const firstTab = makeInitialTab();
  return {
    tabs: [firstTab],
    activeTabId: firstTab.id,
    nextIndex: 2,

    createTab: (customTitle?: string) => {
      const idx = get().nextIndex;
      const trimmed = customTitle?.trim();
      const tab: TerminalTab = {
        id: `term-${idx}`,
        title: trimmed && trimmed.length > 0 ? trimmed : `Terminal ${idx}`,
        createdAt: Date.now(),
      };
      set((state) => ({
        tabs: [...state.tabs, tab],
        activeTabId: tab.id,
        nextIndex: state.nextIndex + 1,
      }));
      return tab;
    },

    setActiveTab: (id: string) => {
      const exists = get().tabs.some((t) => t.id === id);
      if (!exists) return;
      set({ activeTabId: id });
    },

    closeTab: (id: string) => {
      const state = get();
      const idx = state.tabs.findIndex((t) => t.id === id);
      if (idx === -1) return state.activeTabId;

      // Keep at least one terminal tab alive; if closing the last tab, spawn a fresh one
      if (state.tabs.length === 1) {
        const freshIdx = state.nextIndex;
        const freshTab: TerminalTab = {
          id: `term-${freshIdx}`,
          title: `Terminal ${freshIdx}`,
          createdAt: Date.now(),
        };
        set({
          tabs: [freshTab],
          activeTabId: freshTab.id,
          nextIndex: freshIdx + 1,
        });
        return freshTab.id;
      }

      const remaining = state.tabs.filter((t) => t.id !== id);
      let nextActive = state.activeTabId;
      if (state.activeTabId === id) {
        const fallbackIdx = Math.max(0, idx - 1);
        nextActive = remaining[fallbackIdx]?.id ?? remaining[0].id;
      }
      set({
        tabs: remaining,
        activeTabId: nextActive,
      });
      return nextActive;
    },

    renameTab: (id: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;
      set((state) => ({
        tabs: state.tabs.map((t) => (t.id === id ? { ...t, title: trimmed } : t)),
      }));
    },

    resetTabs: () => {
      const fresh = makeInitialTab();
      set({
        tabs: [fresh],
        activeTabId: fresh.id,
        nextIndex: 2,
      });
    },
  };
});
