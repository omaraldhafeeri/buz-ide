import { create } from "zustand";
import { useDapStore } from "@/store/dapStore";
import {
  cancelExtensionInstall,
  ExtensionEntry,
  ExtensionSettingValue,
  ExtensionStatus,
  fetchExtensionsRegistry,
  getExtensionStatuses,
  installExtension,
  InstallProgressEvent,
  subscribeExtensionProgress,
  uninstallExtension,
} from "@/lib/extensions";
import {
  AllExtensionSettingsMap,
  compactSettingsOverrides,
  ExtensionSettingsValues,
  loadAllExtensionSettings,
  resetExtensionSettingsRemote,
  resolveExtensionSettingsSchema,
  saveExtensionSettings,
  validateSettingValue,
} from "@/lib/extensionSettings";

interface ExtensionsState {
  registryName: string;
  extensions: ExtensionEntry[];
  statuses: Record<string, ExtensionStatus>;
  settingsById: AllExtensionSettingsMap;
  settingsLoaded: boolean;
  savingSettingsIds: Record<string, boolean>;
  searchQuery: string;
  isLoading: boolean;
  busyIds: Record<string, boolean>;
  progressById: Record<string, InstallProgressEvent>;
  dismissedRecommendations: Record<string, boolean>;
  error: string | null;
  hasLoadedOnce: boolean;

  setSearchQuery: (q: string) => void;
  setProgress: (evt: InstallProgressEvent) => void;
  refreshRegistry: (registryUrlOverride?: string) => Promise<void>;
  loadSettings: () => Promise<void>;
  updateExtensionSetting: (
    ext: ExtensionEntry,
    key: string,
    value: ExtensionSettingValue
  ) => Promise<{ ok: boolean; error?: string }>;
  resetExtensionSetting: (ext: ExtensionEntry, key: string) => Promise<void>;
  resetAllExtensionSettings: (id: string) => Promise<void>;
  install: (ext: ExtensionEntry) => Promise<void>;
  cancelInstall: (id: string) => Promise<void>;
  uninstall: (id: string) => Promise<void>;
  dismissRecommendation: (id: string) => void;
  clearError: () => void;
}

export const useExtensionsStore = create<ExtensionsState>((set, get) => ({
  registryName: "Buz IDE Extensions",
  extensions: [],
  statuses: {},
  settingsById: {},
  settingsLoaded: false,
  savingSettingsIds: {},
  searchQuery: "",
  isLoading: false,
  busyIds: {},
  progressById: {},
  dismissedRecommendations: {},
  error: null,
  hasLoadedOnce: false,

  setSearchQuery: (q) => set({ searchQuery: q }),

  setProgress: (evt) =>
    set((s) => ({
      progressById: { ...s.progressById, [evt.id]: evt },
    })),

  loadSettings: async () => {
    try {
      const loaded = await loadAllExtensionSettings();
      set({ settingsById: loaded, settingsLoaded: true });
    } catch (err) {
      set({
        settingsLoaded: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  updateExtensionSetting: async (ext, key, value) => {
    const schema = resolveExtensionSettingsSchema(ext);
    const prop = schema.properties[key];
    if (!prop) {
      return { ok: false, error: `Unknown setting '${key}'.` };
    }
    const check = validateSettingValue(prop, value);
    if (!check.valid) {
      return { ok: false, error: check.error };
    }

    const prevMap = get().settingsById;
    const prevForExt = prevMap[ext.id] ?? {};
    const candidate: ExtensionSettingsValues = { ...prevForExt, [key]: value };
    const compacted = compactSettingsOverrides(schema, candidate);

    const nextMap: AllExtensionSettingsMap = { ...prevMap };
    if (Object.keys(compacted).length === 0) {
      delete nextMap[ext.id];
    } else {
      nextMap[ext.id] = compacted;
    }

    set((s) => ({
      settingsById: nextMap,
      savingSettingsIds: { ...s.savingSettingsIds, [ext.id]: true },
      error: null,
    }));

    try {
      await saveExtensionSettings(ext.id, compacted);
      set((s) => {
        const nextSaving = { ...s.savingSettingsIds };
        delete nextSaving[ext.id];
        return { savingSettingsIds: nextSaving };
      });
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => {
        const nextSaving = { ...s.savingSettingsIds };
        delete nextSaving[ext.id];
        return {
          settingsById: prevMap,
          savingSettingsIds: nextSaving,
          error: msg,
        };
      });
      return { ok: false, error: msg };
    }
  },

  resetExtensionSetting: async (ext, key) => {
    const schema = resolveExtensionSettingsSchema(ext);
    const prop = schema.properties[key];
    if (!prop) return;
    await get().updateExtensionSetting(
      ext,
      key,
      Array.isArray(prop.default) ? [...prop.default] : prop.default
    );
  },

  resetAllExtensionSettings: async (id) => {
    const prevMap = get().settingsById;
    if (!(id in prevMap)) return;

    const nextMap: AllExtensionSettingsMap = { ...prevMap };
    delete nextMap[id];

    set((s) => ({
      settingsById: nextMap,
      savingSettingsIds: { ...s.savingSettingsIds, [id]: true },
      error: null,
    }));

    try {
      await resetExtensionSettingsRemote(id);
      set((s) => {
        const nextSaving = { ...s.savingSettingsIds };
        delete nextSaving[id];
        return { savingSettingsIds: nextSaving };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => {
        const nextSaving = { ...s.savingSettingsIds };
        delete nextSaving[id];
        return {
          settingsById: prevMap,
          savingSettingsIds: nextSaving,
          error: msg,
        };
      });
    }
  },

  refreshRegistry: async (registryUrlOverride) => {
    set({ isLoading: true, error: null });
    try {
      const [index, loadedSettings] = await Promise.all([
        fetchExtensionsRegistry(registryUrlOverride),
        get().settingsLoaded ? Promise.resolve(get().settingsById) : loadAllExtensionSettings(),
      ]);
      const statusList = await getExtensionStatuses(index.extensions);
      const statusMap: Record<string, ExtensionStatus> = {};
      for (const s of statusList) {
        statusMap[s.id] = s;
      }
      set({
        registryName: index.registry_name,
        extensions: index.extensions,
        statuses: statusMap,
        settingsById: loadedSettings,
        settingsLoaded: true,
        isLoading: false,
        hasLoadedOnce: true,
      });
    } catch (err) {
      set({
        isLoading: false,
        hasLoadedOnce: true,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  install: async (ext) => {
    set((s) => ({
      busyIds: { ...s.busyIds, [ext.id]: true },
      progressById: {
        ...s.progressById,
        [ext.id]: {
          id: ext.id,
          stage: "preparing",
          downloaded_bytes: 0,
          total_bytes: null,
          percent: null,
          speed_bps: null,
          message: `Preparing ${ext.name}...`,
        },
      },
      error: null,
    }));

    let unlisten: (() => void) | null = null;
    try {
      unlisten = await subscribeExtensionProgress((evt) => {
        if (evt.id === ext.id) {
          get().setProgress(evt);
        }
      });

      await installExtension(ext);
      void useDapStore.getState().loadAdapters();
      const statusList = await getExtensionStatuses(get().extensions);
      const statusMap: Record<string, ExtensionStatus> = {};
      for (const st of statusList) statusMap[st.id] = st;
      set((s) => {
        const nextBusy = { ...s.busyIds };
        const nextProgress = { ...s.progressById };
        delete nextBusy[ext.id];
        delete nextProgress[ext.id];
        return { statuses: statusMap, busyIds: nextBusy, progressById: nextProgress };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const wasCancelled = msg.toLowerCase().includes("cancelled");
      set((s) => {
        const nextBusy = { ...s.busyIds };
        const nextProgress = { ...s.progressById };
        delete nextBusy[ext.id];
        delete nextProgress[ext.id];
        return {
          busyIds: nextBusy,
          progressById: nextProgress,
          error: wasCancelled ? s.error : msg,
        };
      });
    } finally {
      if (unlisten) unlisten();
    }
  },

  cancelInstall: async (id) => {
    set((s) => {
      const cur = s.progressById[id];
      if (!cur) return s;
      return {
        progressById: {
          ...s.progressById,
          [id]: { ...cur, stage: "cancelled", message: "Cancelling..." },
        },
      };
    });
    try {
      await cancelExtensionInstall(id);
    } catch {
      // Ignore cancel errors if installation already finished
    }
  },

  uninstall: async (id) => {
    set((s) => ({
      busyIds: { ...s.busyIds, [id]: true },
      error: null,
    }));
    try {
      await uninstallExtension(id);
      const statusList = await getExtensionStatuses(get().extensions);
      const statusMap: Record<string, ExtensionStatus> = {};
      for (const st of statusList) statusMap[st.id] = st;
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[id];
        return { statuses: statusMap, busyIds: nextBusy };
      });
    } catch (err) {
      set((s) => {
        const nextBusy = { ...s.busyIds };
        delete nextBusy[id];
        return {
          busyIds: nextBusy,
          error: err instanceof Error ? err.message : String(err),
        };
      });
    }
  },

  dismissRecommendation: (id) =>
    set((s) => ({
      dismissedRecommendations: { ...s.dismissedRecommendations, [id]: true },
    })),

  clearError: () => set({ error: null }),
}));
