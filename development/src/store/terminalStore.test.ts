import { beforeEach, describe, expect, it } from "vitest";
import { useTerminalStore } from "./terminalStore";

describe("terminalStore", () => {
  beforeEach(() => {
    useTerminalStore.getState().resetTabs();
  });

  it("starts with a single default Terminal 1 tab", () => {
    const state = useTerminalStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0].id).toBe("term-1");
    expect(state.tabs[0].title).toBe("Terminal 1");
    expect(state.activeTabId).toBe("term-1");
  });

  it("creates new tabs with unique ids and focuses the newly created tab", () => {
    const t2 = useTerminalStore.getState().createTab();
    const t3 = useTerminalStore.getState().createTab("Backend Server");

    const state = useTerminalStore.getState();
    expect(state.tabs).toHaveLength(3);
    expect(t2.id).toBe("term-2");
    expect(t2.title).toBe("Terminal 2");
    expect(t3.id).toBe("term-3");
    expect(t3.title).toBe("Backend Server");
    expect(state.activeTabId).toBe("term-3");
  });

  it("switches active tab only when target id exists", () => {
    useTerminalStore.getState().createTab();
    useTerminalStore.getState().setActiveTab("term-1");
    expect(useTerminalStore.getState().activeTabId).toBe("term-1");

    useTerminalStore.getState().setActiveTab("non-existent");
    expect(useTerminalStore.getState().activeTabId).toBe("term-1");
  });

  it("renames a tab and ignores empty/whitespace names", () => {
    useTerminalStore.getState().renameTab("term-1", "Frontend Vite");
    expect(useTerminalStore.getState().tabs[0].title).toBe("Frontend Vite");

    useTerminalStore.getState().renameTab("term-1", "   ");
    expect(useTerminalStore.getState().tabs[0].title).toBe("Frontend Vite");
  });

  it("closes active tab and falls back to adjacent tab", () => {
    useTerminalStore.getState().createTab("Tab 2");
    useTerminalStore.getState().createTab("Tab 3");
    useTerminalStore.getState().setActiveTab("term-2");

    const nextActive = useTerminalStore.getState().closeTab("term-2");
    const state = useTerminalStore.getState();
    expect(nextActive).toBe("term-1");
    expect(state.activeTabId).toBe("term-1");
    expect(state.tabs.map((t) => t.id)).toEqual(["term-1", "term-3"]);
  });

  it("spawns a fresh replacement tab when closing the last remaining tab", () => {
    const nextActive = useTerminalStore.getState().closeTab("term-1");
    const state = useTerminalStore.getState();
    expect(state.tabs).toHaveLength(1);
    expect(nextActive).toBe("term-2");
    expect(state.tabs[0].id).toBe("term-2");
    expect(state.tabs[0].title).toBe("Terminal 2");
    expect(state.activeTabId).toBe("term-2");
  });
});
