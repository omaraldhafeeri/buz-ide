import { beforeEach, describe, expect, it } from "vitest";
import { useOnboardingStore } from "./onboardingStore";
import {
  defaultLaunchConfigurations,
  detectDapLanguage,
  findMatchingLaunchConfig,
  isSupportedDapLanguage,
} from "@/lib/dap";
import { ExtensionEntry } from "@/lib/extensions";
import {
  getOnboardingExtensions,
  getOnboardingLanguages,
} from "@/lib/onboardingCatalog";

function makeEntry(overrides: Partial<ExtensionEntry> & { id: string; name: string }): ExtensionEntry {
  return {
    subtitle: "",
    category: "language",
    version: "1.0.0",
    description: `${overrides.name} description`,
    publisher: "Buz Marketplace",
    homepage: "",
    license: "MIT",
    official_source: true,
    detect: { binaries: [], version_args: [] },
    platforms: {},
    ...overrides,
  };
}

describe("onboardingStore & Java DAP integration", () => {
  beforeEach(() => {
    useOnboardingStore.getState().resetOnboarding();
  });

  it("opens 2-step quick setup, switches between Languages and Extensions, and persists completion", () => {
    const store = useOnboardingStore.getState();
    expect(store.isOpen).toBe(false);
    expect(store.completed).toBe(false);

    store.openWizard();
    expect(useOnboardingStore.getState().isOpen).toBe(true);
    expect(useOnboardingStore.getState().step).toBe(1);

    store.setStep(2);
    expect(useOnboardingStore.getState().step).toBe(2);

    store.completeOnboarding();
    expect(useOnboardingStore.getState().completed).toBe(true);
    expect(useOnboardingStore.getState().isOpen).toBe(false);
    expect(useOnboardingStore.getState().step).toBe(1);
  });

  it("supports Java as a first-class DAP language with matching launch config", () => {
    const lang = detectDapLanguage("D:\\test code\\Main.java");
    expect(lang).toBe("java");
    expect(isSupportedDapLanguage(lang)).toBe(true);

    const configs = defaultLaunchConfigurations();
    const matched = findMatchingLaunchConfig(configs, lang);
    expect(matched).not.toBeNull();
    expect(matched?.type).toBe("java");
    expect(matched?.name).toContain("Java");
  });

  it("pins top 6 core languages in fixed order and sorts extra GitHub languages below them", () => {
    const entries: ExtensionEntry[] = [
      makeEntry({ id: "zig", name: "Zig", category: "language" }),
      makeEntry({ id: "go", name: "Go", category: "language" }),
      makeEntry({ id: "rust", name: "Rust", category: "language" }),
      makeEntry({ id: "kotlin", name: "Kotlin", category: "language" }),
      makeEntry({ id: "java", name: "Java", category: "language" }),
      makeEntry({ id: "nodejs", name: "Node.js", category: "language" }),
      makeEntry({ id: "c", name: "C / C++", category: "language" }),
      makeEntry({ id: "python", name: "Python", category: "language" }),
      makeEntry({ id: "git-lens", name: "Git Graph", category: "tool" }),
    ];

    const langs = getOnboardingLanguages(entries);
    expect(langs.map((e) => e.id)).toEqual([
      "python",
      "c",
      "java",
      "nodejs",
      "rust",
      "go",
      "kotlin",
      "zig",
    ]);

    const filtered = getOnboardingLanguages(entries, "zig");
    expect(filtered.map((e) => e.id)).toEqual(["zig"]);
  });

  it("excludes built-in default plugins like Live Preview from Step 2 extensions while keeping GitHub & optional extensions", () => {
    const entries: ExtensionEntry[] = [
      makeEntry({
        id: "buz-live-preview",
        name: "Live Preview",
        category: "tool",
        is_plugin: true,
        builtin_plugin: true,
        default_enabled: true,
      }),
      makeEntry({
        id: "python",
        name: "Python",
        category: "language",
      }),
      makeEntry({
        id: "docker-helper",
        name: "Docker Helper",
        category: "tool",
        publisher: "Community",
      }),
      makeEntry({
        id: "security-auditor",
        name: "Security Auditor Agent",
        category: "agent",
        is_plugin: true,
        builtin_plugin: true,
        default_enabled: false,
      }),
    ];

    const exts = getOnboardingExtensions(entries);
    expect(exts.map((e) => e.id)).toEqual(["docker-helper", "security-auditor"]);

    const searched = getOnboardingExtensions(entries, "security");
    expect(searched.map((e) => e.id)).toEqual(["security-auditor"]);
  });

  it("closeWizard closes without marking completed, and openWizard accepts custom initialStep", () => {
    const store = useOnboardingStore.getState();
    store.openWizard(2);
    expect(useOnboardingStore.getState().isOpen).toBe(true);
    expect(useOnboardingStore.getState().step).toBe(2);

    store.closeWizard();
    expect(useOnboardingStore.getState().isOpen).toBe(false);
    expect(useOnboardingStore.getState().completed).toBe(false);
  });
});
