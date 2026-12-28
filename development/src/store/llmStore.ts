import { create } from "zustand";
import type { SavedLlmProvider } from "@/lib/config";
import { getProviderPreset, sortAndCleanDiscoveredModels, testLlmConnection } from "@/lib/llm";

export interface DiscoveredModelEntry {
  model: string;
  providerId: string;
  providerPreset: string;
  providerName: string;
  providerBaseUrl: string;
  providerKind: "local" | "cloud";
}

interface LlmStoreState {
  modelsByProvider: Record<string, string[]>;
  loadingByProvider: Record<string, boolean>;
  errorByProvider: Record<string, string | null>;
  refreshingAll: boolean;
  lastRefreshedAt: number | null;
  refreshProvider: (provider: SavedLlmProvider, apiKeyOverride?: string) => Promise<string[]>;
  refreshAllProviders: (providers: SavedLlmProvider[]) => Promise<void>;
  removeProviderCache: (providerId: string) => void;
  getAllDiscoveredModels: (providers: SavedLlmProvider[]) => DiscoveredModelEntry[];
}

export const useLlmStore = create<LlmStoreState>((set, get) => ({
  modelsByProvider: {},
  loadingByProvider: {},
  errorByProvider: {},
  refreshingAll: false,
  lastRefreshedAt: null,

  refreshProvider: async (provider, apiKeyOverride) => {
    set((s) => ({
      loadingByProvider: { ...s.loadingByProvider, [provider.id]: true },
      errorByProvider: { ...s.errorByProvider, [provider.id]: null },
    }));

    try {
      const preset = getProviderPreset(provider.preset);
      const res = await testLlmConnection(
        provider.preset,
        provider.base_url,
        preset.defaultModel,
        apiKeyOverride
      );

      const rawDiscovered =
        res.availableModels && res.availableModels.length > 0
          ? res.availableModels
          : res.reachable
            ? preset.sampleModels
            : [];
      const discovered = sortAndCleanDiscoveredModels(
        rawDiscovered,
        provider.preset,
        provider.base_url
      );

      set((s) => ({
        modelsByProvider: { ...s.modelsByProvider, [provider.id]: discovered },
        loadingByProvider: { ...s.loadingByProvider, [provider.id]: false },
        errorByProvider: {
          ...s.errorByProvider,
          [provider.id]: res.reachable ? null : res.error ?? "Provider unreachable",
        },
        lastRefreshedAt: Date.now(),
      }));
      return discovered;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => ({
        loadingByProvider: { ...s.loadingByProvider, [provider.id]: false },
        errorByProvider: { ...s.errorByProvider, [provider.id]: msg },
      }));
      return [];
    }
  },

  refreshAllProviders: async (providers) => {
    if (!providers.length) {
      set({ refreshingAll: false });
      return;
    }
    set({ refreshingAll: true });
    await Promise.all(providers.map((p) => get().refreshProvider(p)));
    set({ refreshingAll: false, lastRefreshedAt: Date.now() });
  },

  removeProviderCache: (providerId) => {
    set((s) => {
      const nextModels = { ...s.modelsByProvider };
      const nextLoading = { ...s.loadingByProvider };
      const nextErrors = { ...s.errorByProvider };
      delete nextModels[providerId];
      delete nextLoading[providerId];
      delete nextErrors[providerId];
      return {
        modelsByProvider: nextModels,
        loadingByProvider: nextLoading,
        errorByProvider: nextErrors,
      };
    });
  },

  getAllDiscoveredModels: (providers) => {
    const { modelsByProvider } = get();
    const list: DiscoveredModelEntry[] = [];
    for (const p of providers) {
      const liveModels = modelsByProvider[p.id] ?? [];
      const fallbackModels =
        liveModels.length > 0 ? liveModels : getProviderPreset(p.preset).sampleModels;
      for (const m of fallbackModels) {
        list.push({
          model: m,
          providerId: p.id,
          providerPreset: p.preset,
          providerName: p.name,
          providerBaseUrl: p.base_url,
          providerKind: p.kind,
        });
      }
    }
    return list;
  },
}));
