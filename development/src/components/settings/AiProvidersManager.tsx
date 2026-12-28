import { useMemo, useState } from "react";
import {
  CheckSquare,
  Cloud,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { ProviderIcon } from "@/components/ai/ProviderIcon";
import { ModelPickerPopover } from "@/components/ai/ModelPickerPopover";
import type { LlmConfig, SavedLlmProvider } from "@/lib/config";
import {
  LLM_PROVIDER_PRESETS,
  deleteLlmApiKey,
  detectProviderFromApiKey,
  getProviderPreset,
  isCloudProvider,
  setLlmApiKey,
} from "@/lib/llm";
import { cn } from "@/lib/utils";
import { useLlmStore, type DiscoveredModelEntry } from "@/store/llmStore";

interface AiProvidersManagerProps {
  llm: LlmConfig;
  onChangeLlm: (updater: (prev: LlmConfig) => LlmConfig) => void;
}

interface ProviderDialogState {
  mode: "add" | "edit";
  id: string;
  preset: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  detectedPreset: string | null;
  saving: boolean;
  error: string | null;
}

export function AiProvidersManager({ llm, onChangeLlm }: AiProvidersManagerProps) {
  const providers = llm.providers ?? [];
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dialog, setDialog] = useState<ProviderDialogState | null>(null);

  const modelsByProvider = useLlmStore((s) => s.modelsByProvider);
  const loadingByProvider = useLlmStore((s) => s.loadingByProvider);
  const errorByProvider = useLlmStore((s) => s.errorByProvider);
  const refreshingAll = useLlmStore((s) => s.refreshingAll);
  const refreshProvider = useLlmStore((s) => s.refreshProvider);
  const refreshAllProviders = useLlmStore((s) => s.refreshAllProviders);
  const removeProviderCache = useLlmStore((s) => s.removeProviderCache);

  const allSelected =
    providers.length > 0 && selectedIds.length === providers.length;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(providers.map((p) => p.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const openAddDialog = () => {
    const defaultPreset = getProviderPreset("ollama");
    setDialog({
      mode: "add",
      id: `provider-${Date.now()}`,
      preset: defaultPreset.id,
      name: defaultPreset.shortName,
      baseUrl: defaultPreset.defaultBaseUrl,
      apiKey: "",
      detectedPreset: null,
      saving: false,
      error: null,
    });
  };

  const openEditDialog = (provider: SavedLlmProvider) => {
    setDialog({
      mode: "edit",
      id: provider.id,
      preset: provider.preset,
      name: provider.name,
      baseUrl: provider.base_url,
      apiKey: "", // Never expose saved API keys in plaintext
      detectedPreset: null,
      saving: false,
      error: null,
    });
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = getProviderPreset(presetId);
    setDialog((prev) =>
      prev
        ? {
            ...prev,
            preset: preset.id,
            name: preset.shortName,
            baseUrl: preset.defaultBaseUrl,
            detectedPreset: null,
            error: null,
          }
        : null
    );
  };

  const handleApiKeyChange = (val: string) => {
    const detected = detectProviderFromApiKey(val);
    setDialog((prev) => {
      if (!prev) return null;
      if (detected && detected !== prev.preset) {
        const preset = getProviderPreset(detected);
        return {
          ...prev,
          apiKey: val,
          preset: preset.id,
          name: preset.shortName,
          baseUrl: preset.defaultBaseUrl,
          detectedPreset: preset.id,
          error: null,
        };
      }
      return {
        ...prev,
        apiKey: val,
        detectedPreset: detected,
        error: null,
      };
    });
  };

  const handleSaveProvider = async () => {
    if (!dialog) return;
    const trimmedName = dialog.name.trim();
    const trimmedUrl = dialog.baseUrl.trim();
    if (!trimmedName) {
      setDialog((prev) => (prev ? { ...prev, error: "Provider name is required." } : null));
      return;
    }
    if (!trimmedUrl) {
      setDialog((prev) => (prev ? { ...prev, error: "API Base URL is required." } : null));
      return;
    }

    const preset = getProviderPreset(dialog.preset);
    const kind: "local" | "cloud" = isCloudProvider(preset.id, trimmedUrl)
      ? "cloud"
      : "local";

    const existingProvider = providers.find((p) => p.id === dialog.id);
    const willHaveKey =
      Boolean(dialog.apiKey.trim()) || Boolean(existingProvider?.has_key);

    if (preset.requiresKey && !willHaveKey && dialog.mode === "add") {
      setDialog((prev) =>
        prev
          ? {
              ...prev,
              error: `An API key is required for ${preset.shortName}. It will be stored encrypted in your OS Keychain.`,
            }
          : null
      );
      return;
    }

    setDialog((prev) => (prev ? { ...prev, saving: true, error: null } : null));

    try {
      if (dialog.apiKey.trim()) {
        await setLlmApiKey(preset.id, dialog.apiKey.trim());
      }

      const savedProvider: SavedLlmProvider = {
        id: dialog.id,
        preset: preset.id,
        name: trimmedName,
        kind,
        base_url: trimmedUrl,
        has_key: willHaveKey,
      };

      onChangeLlm((prev) => {
        const prevList = prev.providers ?? [];
        const exists = prevList.some((p) => p.id === savedProvider.id);
        const nextList = exists
          ? prevList.map((p) => (p.id === savedProvider.id ? savedProvider : p))
          : [...prevList, savedProvider];

        // If this is the first provider or currently active provider, sync top-level llm fields
        const shouldSyncActive =
          prevList.length === 0 || prev.active_provider_id === savedProvider.id;

        return {
          ...prev,
          providers: nextList,
          ...(shouldSyncActive
            ? {
                active_provider_id: savedProvider.id,
                provider: savedProvider.preset,
                base_url: savedProvider.base_url,
              }
            : {}),
        };
      });

      const keyForFetch = dialog.apiKey.trim() || undefined;
      setDialog(null);

      // Immediately fetch models from this provider
      const discovered = await refreshProvider(savedProvider, keyForFetch);
      if (discovered.length > 0 && !llm.model.trim()) {
        onChangeLlm((prev) => ({
          ...prev,
          active_provider_id: savedProvider.id,
          provider: savedProvider.preset,
          base_url: savedProvider.base_url,
          model: discovered[0],
        }));
      }
    } catch (err) {
      setDialog((prev) =>
        prev
          ? {
              ...prev,
              saving: false,
              error: err instanceof Error ? err.message : String(err),
            }
          : null
      );
    }
  };

  const handleDeleteProviders = async (idsToDelete: string[]) => {
    if (idsToDelete.length === 0) return;
    const toRemove = providers.filter((p) => idsToDelete.includes(p.id));
    const remaining = providers.filter((p) => !idsToDelete.includes(p.id));

    for (const removed of toRemove) {
      removeProviderCache(removed.id);
      const stillUsesPreset = remaining.some((p) => p.preset === removed.preset);
      if (!stillUsesPreset && removed.has_key) {
        await deleteLlmApiKey(removed.preset).catch(() => {});
      }
    }

    setSelectedIds((prev) => prev.filter((id) => !idsToDelete.includes(id)));

    onChangeLlm((prev) => {
      const nextProviders = (prev.providers ?? []).filter(
        (p) => !idsToDelete.includes(p.id)
      );
      const activeRemoved = idsToDelete.includes(prev.active_provider_id ?? "");
      if (activeRemoved) {
        const fallback = nextProviders[0];
        return {
          ...prev,
          providers: nextProviders,
          active_provider_id: fallback?.id ?? "",
          provider: fallback?.preset ?? "ollama",
          base_url: fallback?.base_url ?? "http://localhost:11434",
          model: fallback ? "" : "",
        };
      }
      return {
        ...prev,
        providers: nextProviders,
      };
    });
  };

  const handleSelectModel = (entry: DiscoveredModelEntry) => {
    onChangeLlm((prev) => ({
      ...prev,
      active_provider_id: entry.providerId,
      provider: entry.providerPreset,
      base_url: entry.providerBaseUrl,
      model: entry.model,
    }));
  };

  const activePresetMeta = useMemo(
    () => (dialog ? getProviderPreset(dialog.preset) : null),
    [dialog]
  );

  return (
    <div className="space-y-5">
      {/* PART 1: PROVIDERS TABLE */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Providers (Local &amp; Cloud)
            </h4>
            <p className="mt-0.5 text-[11px] text-muted-foreground/80">
              Double-click any provider row to edit. API keys are encrypted in your OS Keychain and never displayed.
            </p>
          </div>
          {providers.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={refreshingAll}
              onClick={() => void refreshAllProviders(providers)}
              className="h-7 gap-1.5 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <RefreshCw
                className={cn("h-3 w-3", refreshingAll && "animate-spin")}
              />
              <span>Refresh Models</span>
            </Button>
          )}
        </div>

        <div
          data-testid="providers-table"
          className="overflow-hidden rounded-lg border border-border bg-card/60"
        >
          {/* Table Header */}
          <div className="flex items-center justify-between border-b border-border/70 bg-secondary/50 px-3 py-2 text-[11px] font-medium text-muted-foreground">
            <div className="flex items-center gap-2.5">
              <Checkbox
                aria-label="Select all providers"
                data-testid="providers-select-all"
                checked={allSelected}
                disabled={providers.length === 0}
                onCheckedChange={toggleSelectAll}
              />
              <span>Provider</span>
            </div>

            {selectedIds.length > 0 ? (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-foreground">
                  {selectedIds.length} selected
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  data-testid="providers-bulk-delete"
                  onClick={() => void handleDeleteProviders(selectedIds)}
                  className="h-6 gap-1 px-2 text-[11px]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete Selected</span>
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-6 pr-1 text-[10px] uppercase tracking-wider text-muted-foreground/80">
                <span>Models</span>
                <span>Actions</span>
              </div>
            )}
          </div>

          {/* Table Body */}
          {providers.length === 0 ? (
            <div
              data-testid="providers-empty-state"
              className="flex flex-col items-center justify-center px-6 py-9 text-center"
            >
              <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-border/80 bg-secondary/80 text-muted-foreground">
                <Cloud className="h-4 w-4" />
              </div>
              <p className="text-xs font-medium text-foreground">
                No providers configured yet
              </p>
              <p className="mt-1 max-w-xs text-[11px] text-muted-foreground">
                Add a local Ollama server or a cloud API key (OpenAI, Gemini, Anthropic, Groq, OpenRouter) to auto-discover models.
              </p>
              <Button
                type="button"
                size="sm"
                data-testid="add-provider-empty-btn"
                onClick={openAddDialog}
                className="mt-4 h-8 gap-1.5 px-3.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Provider</span>
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border/50">
              {providers.map((provider) => {
                const isSelected = selectedIds.includes(provider.id);
                const isLoading = Boolean(loadingByProvider[provider.id]);
                const discovered = modelsByProvider[provider.id] ?? [];
                const err = errorByProvider[provider.id];

                return (
                  <div
                    key={provider.id}
                    data-testid={`provider-row-${provider.id}`}
                    onDoubleClick={() => openEditDialog(provider)}
                    title="Double-click to edit provider"
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-secondary/70",
                      isSelected && "bg-secondary/90"
                    )}
                  >
                    {/* Left: Checkbox + Icon + Details */}
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          aria-label={`Select ${provider.name}`}
                          checked={isSelected}
                          onCheckedChange={() => toggleSelectOne(provider.id)}
                        />
                      </div>

                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border/70 bg-secondary">
                        <ProviderIcon preset={provider.preset} className="h-4 w-4" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-foreground">
                            {provider.name}
                          </span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "h-4 gap-1 px-1.5 font-mono text-[10px] font-normal",
                              provider.kind === "cloud"
                                ? "border-sky-500/35 bg-sky-500/10 text-sky-300"
                                : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                            )}
                          >
                            {provider.kind === "cloud" ? (
                              <Cloud className="h-2.5 w-2.5" />
                            ) : (
                              <Shield className="h-2.5 w-2.5" />
                            )}
                            <span>{provider.kind === "cloud" ? "Cloud" : "Local"}</span>
                          </Badge>
                          {provider.has_key && (
                            <span
                              title="API key stored encrypted in OS Keychain"
                              className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground"
                            >
                              <KeyRound className="h-2.5 w-2.5 text-emerald-400" />
                              <span>••••••</span>
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 truncate font-mono text-[10px] text-muted-foreground">
                          <span className="truncate">{provider.base_url}</span>
                          {err && (
                            <span className="truncate text-amber-400" title={err}>
                              · Offline
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Model count + Edit/Delete */}
                    <div
                      className="flex shrink-0 items-center gap-2"
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <span className="min-w-[64px] text-right font-mono text-[11px] text-muted-foreground">
                        {isLoading ? (
                          <Loader2 className="ml-auto h-3 w-3 animate-spin text-muted-foreground" />
                        ) : discovered.length > 0 ? (
                          `${discovered.length} models`
                        ) : (
                          "ready"
                        )}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${provider.name}`}
                        onClick={() => openEditDialog(provider)}
                        className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${provider.name}`}
                        onClick={() => void handleDeleteProviders([provider.id])}
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom-right Add Provider button when table is populated */}
        {providers.length > 0 && (
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-testid="add-provider-bottom-btn"
              onClick={openAddDialog}
              className="h-8 gap-1.5 px-3 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Provider</span>
            </Button>
          </div>
        )}
      </div>

      {/* PART 2: MODELS & TEMPERATURE */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Models &amp; Sampling
        </h4>
        <div className="divide-y divide-border/50 rounded-lg border border-border bg-card/50 px-4">
          <div className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-md space-y-0.5">
              <div className="text-xs font-medium text-foreground">
                Active Model
              </div>
              <div className="text-[11px] leading-relaxed text-muted-foreground">
                Models are discovered automatically from your configured providers every time Buz IDE launches.
              </div>
            </div>
            <div className="shrink-0">
              <ModelPickerPopover
                providers={providers}
                activeProviderId={llm.active_provider_id}
                activeProviderPreset={llm.provider}
                activeModel={llm.model}
                onSelect={handleSelectModel}
                onRefresh={() => void refreshAllProviders(providers)}
                align="down"
                placeholder="Select a model..."
                testId="settings-model-picker"
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-md space-y-0.5">
              <div className="text-xs font-medium text-foreground">
                Temperature
              </div>
              <div className="text-[11px] leading-relaxed text-muted-foreground">
                Lower values (0.2–0.4) give more deterministic, focused mentoring.
              </div>
            </div>
            <div className="flex w-52 shrink-0 items-center gap-3">
              <input
                type="range"
                aria-label="Temperature"
                min={0}
                max={2}
                step={0.1}
                value={llm.temperature}
                onChange={(e) =>
                  onChangeLlm((prev) => ({
                    ...prev,
                    temperature: Number(Number(e.target.value).toFixed(1)),
                  }))
                }
                className="h-1.5 w-36 accent-foreground"
              />
              <span className="w-8 text-right font-mono text-xs text-foreground">
                {llm.temperature.toFixed(1)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ADD / EDIT PROVIDER SUB-DIALOG */}
      {dialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={dialog.mode === "add" ? "Add AI Provider" : "Edit AI Provider"}
          data-testid="provider-editor-dialog"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !dialog.saving) setDialog(null);
          }}
        >
          <div className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-popover text-foreground shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <ProviderIcon preset={dialog.preset} className="h-4 w-4" />
                <h3 className="text-xs font-semibold text-foreground">
                  {dialog.mode === "add" ? "Add AI Provider" : `Edit ${dialog.name}`}
                </h3>
              </div>
              <button
                type="button"
                aria-label="Close provider dialog"
                onClick={() => !dialog.saving && setDialog(null)}
                className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {/* Preset grid (custom dark pills — zero white native select!) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Provider Type
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {LLM_PROVIDER_PRESETS.map((preset) => {
                    const active = dialog.preset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={cn(
                          "flex flex-col items-center gap-1 rounded-md border px-2 py-2 text-[11px] transition-colors",
                          active
                            ? "border-foreground/50 bg-accent text-foreground"
                            : "border-border/70 bg-background/60 text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                        )}
                      >
                        <ProviderIcon preset={preset.id} className="h-4 w-4" />
                        <span className="truncate">{preset.shortName}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* API Key (for Cloud or Custom) */}
              {activePresetMeta && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      {activePresetMeta.requiresKey ? "API Key (Hidden & Encrypted)" : "API Key (Optional for Local · Paste Cloud Key to Auto-Detect)"}
                    </label>
                    {dialog.detectedPreset && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                        <Sparkles className="h-2.5 w-2.5" />
                        Auto-detected: {getProviderPreset(dialog.detectedPreset).shortName}
                      </span>
                    )}
                  </div>
                  <Input
                    type="password"
                    autoComplete="off"
                    data-testid="provider-api-key-input"
                    value={dialog.apiKey}
                    onChange={(e) => handleApiKeyChange(e.target.value)}
                    placeholder={
                      dialog.mode === "edit"
                        ? "•••••••• (saved securely — type to replace)"
                        : "Paste API key (auto-detects OpenAI, Gemini, Anthropic, Groq...)"
                    }
                    className="h-8 bg-background font-mono text-xs"
                  />
                </div>
              )}

              {/* Provider Display Name */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  Display Name
                </label>
                <Input
                  value={dialog.name}
                  onChange={(e) =>
                    setDialog((prev) => (prev ? { ...prev, name: e.target.value } : null))
                  }
                  placeholder="e.g. Ollama Local, OpenAI, Groq"
                  className="h-8 bg-background text-xs"
                />
              </div>

              {/* API Base URL */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-muted-foreground">
                  API Base URL
                </label>
                <Input
                  value={dialog.baseUrl}
                  onChange={(e) =>
                    setDialog((prev) =>
                      prev ? { ...prev, baseUrl: e.target.value } : null
                    )
                  }
                  placeholder="http://localhost:11434"
                  className="h-8 bg-background font-mono text-xs"
                />
              </div>

              {dialog.error && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
                  {dialog.error}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-4 py-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={dialog.saving}
                onClick={() => setDialog(null)}
                className="h-8 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                data-testid="provider-save-btn"
                disabled={dialog.saving}
                onClick={() => void handleSaveProvider()}
                className="h-8 gap-1.5 text-xs"
              >
                {dialog.saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckSquare className="h-3.5 w-3.5" />
                )}
                <span>{dialog.mode === "add" ? "Save Provider" : "Update Provider"}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
