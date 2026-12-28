import { describe, expect, it } from "vitest";
import type { ExtensionEntry, ExtensionStatus } from "@/lib/extensions";
import {
  filterByMarketplaceCategory,
  getExtensionTypeBadge,
  partitionExtensionsForSidebar,
  shouldSectionBeOpen,
} from "@/lib/marketplaceSections";

function makeExt(overrides: Partial<ExtensionEntry>): ExtensionEntry {
  return {
    id: "ext-1",
    name: "Sample Extension",
    category: "tool",
    version: "1.0.0",
    description: "Test extension",
    publisher: "Buz IDE",
    homepage: "https://buz.local",
    license: "MIT",
    official_source: true,
    detect: { binaries: [], version_args: [] },
    platforms: {},
    ...overrides,
  };
}

const LIVE_PREVIEW = makeExt({
  id: "buz-live-preview",
  name: "Live Preview",
  category: "tool",
  is_plugin: true,
  builtin_plugin: true,
  default_enabled: true,
});

const SUBAGENT_ORCH = makeExt({
  id: "buz-subagent-orchestrator",
  name: "Sub-Agent Orchestrator",
  category: "agent",
  is_plugin: true,
  builtin_plugin: true,
  default_enabled: false,
});

const QUICK_THEME = makeExt({
  id: "buz-quick-theme",
  name: "Quick Theme Switcher",
  category: "theme",
  is_plugin: true,
  builtin_plugin: true,
  default_enabled: false,
});

const CUSTOM_AGENT = makeExt({
  id: "docs-writer-agent",
  name: "Docs Writer Agent",
  category: "agent",
  is_plugin: true,
  builtin_plugin: false,
  default_enabled: true,
});

const JAVA_LANG = makeExt({
  id: "java",
  name: "Java (Temurin JDK)",
  category: "language",
  is_plugin: false,
});

const PYTHON_LANG = makeExt({
  id: "python",
  name: "Python",
  category: "language",
  is_plugin: false,
});

describe("marketplaceSections", () => {
  it("separates built-in defaults, user-installed extensions, and uninstalled marketplace items", () => {
    const all = [LIVE_PREVIEW, SUBAGENT_ORCH, QUICK_THEME, CUSTOM_AGENT, JAVA_LANG, PYTHON_LANG];
    const statuses: Record<string, ExtensionStatus> = {
      java: {
        id: "java",
        buz_installed: true,
        system_detected: false,
        installed_version: "21",
        system_version: null,
        bin_dir: "/buz/java/bin",
      },
      python: {
        id: "python",
        buz_installed: false,
        system_detected: false,
        installed_version: null,
        system_version: null,
        bin_dir: null,
      },
    };
    const enabledSet = new Set(["buz-live-preview", "docs-writer-agent"]);

    const parts = partitionExtensionsForSidebar(all, statuses, (id) => enabledSet.has(id));

    expect(parts.builtIn.map((i) => i.ext.id)).toEqual(["buz-live-preview"]);
    expect(parts.installed.map((i) => i.ext.id)).toEqual(["docs-writer-agent", "java"]);
    expect(parts.marketplace.map((i) => i.ext.id)).toEqual([
      "buz-subagent-orchestrator",
      "buz-quick-theme",
      "python",
    ]);
    expect(parts.marketplace.every((i) => !i.isInstalled)).toBe(true);
  });

  it("keeps disabled built-in and disabled custom plug-ins in their own sections instead of dumping them into Marketplace", () => {
    const all = [LIVE_PREVIEW, CUSTOM_AGENT, SUBAGENT_ORCH];
    const enabledSet = new Set<string>(); // all disabled

    const parts = partitionExtensionsForSidebar(all, {}, (id) => enabledSet.has(id));

    expect(parts.builtIn.map((i) => ({ id: i.ext.id, enabled: i.isEnabled }))).toEqual([
      { id: "buz-live-preview", enabled: false },
    ]);
    expect(parts.installed.map((i) => ({ id: i.ext.id, enabled: i.isEnabled }))).toEqual([
      { id: "docs-writer-agent", enabled: false },
    ]);
    expect(parts.marketplace.map((i) => i.ext.id)).toEqual(["buz-subagent-orchestrator"]);
  });

  it("moves optional marketplace plug-ins into Installed when enabled and back to Marketplace when uninstalled", () => {
    const all = [SUBAGENT_ORCH];
    const before = partitionExtensionsForSidebar(all, {}, () => false);
    expect(before.marketplace.map((i) => i.ext.id)).toEqual(["buz-subagent-orchestrator"]);
    expect(before.installed).toHaveLength(0);

    const after = partitionExtensionsForSidebar(all, {}, (id) => id === "buz-subagent-orchestrator");
    expect(after.installed.map((i) => i.ext.id)).toEqual(["buz-subagent-orchestrator"]);
    expect(after.marketplace).toHaveLength(0);
  });

  it("filters accurately by category bucket and generates descriptive type badges", () => {
    const all = [LIVE_PREVIEW, SUBAGENT_ORCH, QUICK_THEME, JAVA_LANG];

    expect(filterByMarketplaceCategory(all, "all")).toHaveLength(4);
    expect(filterByMarketplaceCategory(all, "language").map((e) => e.id)).toEqual(["java"]);
    expect(filterByMarketplaceCategory(all, "agent").map((e) => e.id)).toEqual([
      "buz-subagent-orchestrator",
    ]);
    expect(filterByMarketplaceCategory(all, "theme").map((e) => e.id)).toEqual([
      "buz-quick-theme",
    ]);
    expect(filterByMarketplaceCategory(all, "tool").map((e) => e.id)).toEqual([
      "buz-live-preview",
    ]);

    expect(getExtensionTypeBadge(LIVE_PREVIEW)).toBe("UI Tool");
    expect(getExtensionTypeBadge(SUBAGENT_ORCH)).toBe("Agent");
    expect(getExtensionTypeBadge(QUICK_THEME)).toBe("Theme");
    expect(getExtensionTypeBadge(JAVA_LANG)).toBe("Language");
  });

  it("auto-expands collapsed sections when a search query matches items", () => {
    expect(shouldSectionBeOpen(false, false, 2)).toBe(false);
    expect(shouldSectionBeOpen(false, true, 2)).toBe(true);
    expect(shouldSectionBeOpen(false, true, 0)).toBe(false);
    expect(shouldSectionBeOpen(true, false, 0)).toBe(true);
  });
});
