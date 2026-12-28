/**
 * Vitest global setup: ensures a spec-compliant Web Storage `localStorage`
 * is always attached to `globalThis` and `window`, preventing Node.js 22.4+/25+
 * experimental `--localstorage-file` stub from shadowing jsdom's Storage.
 */
function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      const k = String(key);
      return store.has(k) ? store.get(k)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(String(key));
    },
    setItem(key: string, value: string) {
      store.set(String(key), String(value));
    },
  };
}

// Only polyfill inside DOM/jsdom test environments (preserve Node-only SSR/fallback branch coverage)
if (typeof window !== "undefined") {
  const current = (globalThis as { localStorage?: Partial<Storage> }).localStorage;
  if (
    !current ||
    typeof current.getItem !== "function" ||
    typeof current.setItem !== "function" ||
    typeof current.clear !== "function"
  ) {
    const polyfill = createMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: polyfill,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(window, "localStorage", {
      value: polyfill,
      configurable: true,
      writable: true,
    });
  }
}
