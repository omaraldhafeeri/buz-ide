import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  ExtensionEntry,
  ExtensionSettingProperty,
  ExtensionSettingValue,
} from "@/lib/extensions";
import {
  getModifiedSettingKeys,
  getOrderedSettingFields,
  resolveEffectiveSettings,
  resolveExtensionSettingsSchema,
  validateSettingValue,
} from "@/lib/extensionSettings";
import { useExtensionsStore } from "@/store/extensionsStore";

interface SettingRowProps {
  extensionId: string;
  settingKey: string;
  prop: ExtensionSettingProperty;
  value: ExtensionSettingValue;
  isModified: boolean;
  onCommit: (value: ExtensionSettingValue) => Promise<{ ok: boolean; error?: string }>;
  onReset: () => Promise<void>;
}

function SettingRow({
  extensionId,
  settingKey,
  prop,
  value,
  isModified,
  onCommit,
  onReset,
}: SettingRowProps) {
  const [textDraft, setTextDraft] = useState<string>(
    typeof value === "string" || typeof value === "number" ? String(value) : ""
  );
  const [arrayDraft, setArrayDraft] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof value === "string" || typeof value === "number") {
      setTextDraft(String(value));
      setValidationError(null);
    }
  }, [value]);

  const commitText = async (raw: string) => {
    if (prop.type === "number") {
      if (raw.trim() === "") {
        setValidationError("Please enter a valid number.");
        return;
      }
      const parsed = Number(raw);
      const check = validateSettingValue(prop, parsed);
      if (!check.valid) {
        setValidationError(check.error ?? "Invalid number.");
        return;
      }
      setValidationError(null);
      if (parsed !== value) {
        const res = await onCommit(parsed);
        if (!res.ok && res.error) setValidationError(res.error);
      }
      return;
    }

    const check = validateSettingValue(prop, raw);
    if (!check.valid) {
      setValidationError(check.error ?? "Invalid value.");
      return;
    }
    setValidationError(null);
    if (raw !== value) {
      const res = await onCommit(raw);
      if (!res.ok && res.error) setValidationError(res.error);
    }
  };

  const handleAddArrayItem = async () => {
    const trimmed = arrayDraft.trim();
    if (!trimmed) return;
    const current = Array.isArray(value) ? value : [];
    if (current.includes(trimmed)) {
      setValidationError("Item already exists in the list.");
      return;
    }
    setValidationError(null);
    const next = [...current, trimmed];
    const res = await onCommit(next);
    if (res.ok) {
      setArrayDraft("");
    } else if (res.error) {
      setValidationError(res.error);
    }
  };

  const handleRemoveArrayItem = async (idx: number) => {
    const current = Array.isArray(value) ? value : [];
    const next = current.filter((_, i) => i !== idx);
    await onCommit(next);
  };

  const enumOptions = prop.enum ?? [];
  const selectedEnumIndex =
    prop.type === "enum" && typeof value === "string"
      ? enumOptions.indexOf(value)
      : -1;
  const selectedEnumDesc =
    selectedEnumIndex >= 0 ? prop.enumDescriptions?.[selectedEnumIndex] : undefined;

  return (
    <div
      data-testid={`ext-setting-row-${settingKey}`}
      className={`group rounded-md border border-border/50 bg-secondary/20 py-3 px-3.5 transition-colors hover:border-border/80 ${
        isModified
          ? "border-s-2 border-s-blue-500"
          : "border-s-2 border-s-transparent"
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={`ext-setting-${extensionId}-${settingKey}`}
              className="text-xs font-semibold text-foreground"
            >
              {prop.title}
            </label>
            <span className="rounded bg-secondary/90 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {extensionId}.{settingKey}
            </span>
            {isModified && (
              <span
                data-testid={`ext-setting-modified-${settingKey}`}
                className="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-400"
              >
                Modified
              </span>
            )}
          </div>
          {prop.description && (
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
              {prop.description}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {prop.type === "boolean" && (
            <button
              id={`ext-setting-${extensionId}-${settingKey}`}
              type="button"
              role="switch"
              aria-checked={Boolean(value)}
              data-testid={`ext-setting-input-${settingKey}`}
              onClick={() => void onCommit(!Boolean(value))}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                value
                  ? "border-blue-500/70 bg-blue-600"
                  : "border-border bg-secondary"
              }`}
            >
              <span
                className={`pointer-events-none block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                  value ? "translate-x-4 rtl:-translate-x-4" : "translate-x-0.5 rtl:-translate-x-0.5"
                }`}
              />
            </button>
          )}

          {isModified && (
            <Button
              size="icon"
              variant="ghost"
              data-testid={`ext-setting-reset-${settingKey}`}
              onClick={() => void onReset()}
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
              title="Reset setting to default"
            >
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>

      {/* Non-boolean controls sit cleanly below the description for generous horizontal room */}
      {prop.type === "enum" && (
        <div className="mt-2.5 space-y-1.5">
          <select
            id={`ext-setting-${extensionId}-${settingKey}`}
            data-testid={`ext-setting-input-${settingKey}`}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => void onCommit(e.target.value)}
            className="h-8 w-full max-w-md rounded-md border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-blue-500/70"
          >
            {enumOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          {selectedEnumDesc && (
            <p className="text-[11px] text-muted-foreground/85">
              {selectedEnumDesc}
            </p>
          )}
        </div>
      )}

      {(prop.type === "string" || prop.type === "number") && (
        <div className="mt-2.5 flex max-w-md items-center gap-1.5">
          <div className="relative flex-1">
            <Input
              id={`ext-setting-${extensionId}-${settingKey}`}
              data-testid={`ext-setting-input-${settingKey}`}
              type={
                prop.type === "number"
                  ? "number"
                  : prop.secret && !showSecret
                    ? "password"
                    : "text"
              }
              min={prop.type === "number" ? prop.minimum : undefined}
              max={prop.type === "number" ? prop.maximum : undefined}
              step={prop.type === "number" ? prop.step : undefined}
              value={textDraft}
              placeholder={prop.placeholder}
              onChange={(e) => {
                const next = e.target.value;
                setTextDraft(next);
                if (prop.type === "number") {
                  if (next.trim() === "") {
                    setValidationError("Please enter a valid number.");
                    return;
                  }
                  const parsed = Number(next);
                  const check = validateSettingValue(prop, parsed);
                  if (!check.valid) {
                    setValidationError(check.error ?? "Invalid number.");
                  } else {
                    setValidationError(null);
                    if (parsed !== value) {
                      void onCommit(parsed);
                    }
                  }
                }
              }}
              onBlur={(e) => void commitText(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitText(e.currentTarget.value);
                }
              }}
              className={`h-8 bg-background text-xs font-mono ${
                prop.secret ? "pe-8" : ""
              } ${validationError ? "border-destructive focus-visible:ring-destructive" : ""}`}
            />
            {prop.secret && prop.type === "string" && (
              <button
                type="button"
                onClick={() => setShowSecret((v) => !v)}
                className="absolute top-1/2 end-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                title={showSecret ? "Hide value" : "Show value"}
              >
                {showSecret ? (
                  <EyeOff className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
          {prop.type === "number" &&
            (prop.minimum !== undefined || prop.maximum !== undefined) && (
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {prop.minimum ?? "−∞"}..{prop.maximum ?? "∞"}
              </span>
            )}
        </div>
      )}

      {prop.type === "array" && (
        <div className="mt-2.5 max-w-lg space-y-2">
          <div className="flex items-center gap-1.5">
            <Input
              id={`ext-setting-${extensionId}-${settingKey}`}
              data-testid={`ext-setting-input-${settingKey}`}
              value={arrayDraft}
              placeholder={prop.placeholder ?? "Add item..."}
              onChange={(e) => {
                setArrayDraft(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddArrayItem();
                }
              }}
              className="h-8 flex-1 bg-background font-mono text-xs"
            />
            <Button
              size="sm"
              variant="secondary"
              data-testid={`ext-setting-add-${settingKey}`}
              onClick={() => void handleAddArrayItem()}
              className="h-8 gap-1 px-2.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </Button>
          </div>
          {Array.isArray(value) && value.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {value.map((item, idx) => (
                <span
                  key={`${item}-${idx}`}
                  className="inline-flex items-center gap-1 rounded border border-border/70 bg-background px-2 py-0.5 font-mono text-[11px] text-foreground"
                >
                  <span>{item}</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveArrayItem(idx)}
                    className="text-muted-foreground hover:text-destructive"
                    title="Remove"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {validationError && (
        <div
          data-testid={`ext-setting-error-${settingKey}`}
          className="mt-2 flex items-center gap-1.5 text-[11px] text-destructive"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{validationError}</span>
        </div>
      )}
    </div>
  );
}

export function ExtensionSettingsView({ ext }: { ext: ExtensionEntry }) {
  const {
    settingsById,
    settingsLoaded,
    savingSettingsIds,
    loadSettings,
    updateExtensionSetting,
    resetExtensionSetting,
    resetAllExtensionSettings,
  } = useExtensionsStore();

  const [query, setQuery] = useState("");
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (!settingsLoaded) {
      void loadSettings();
    }
  }, [settingsLoaded, loadSettings]);

  const schema = useMemo(() => resolveExtensionSettingsSchema(ext), [ext]);
  const fields = useMemo(() => getOrderedSettingFields(schema), [schema]);
  const savedOverrides = settingsById[ext.id];
  const effectiveValues = useMemo(
    () => resolveEffectiveSettings(schema, savedOverrides),
    [schema, savedOverrides]
  );
  const modifiedKeys = useMemo(
    () => getModifiedSettingKeys(schema, savedOverrides),
    [schema, savedOverrides]
  );
  const modifiedSet = useMemo(() => new Set(modifiedKeys), [modifiedKeys]);
  const isSaving = Boolean(savingSettingsIds[ext.id]);

  const filteredFields = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return fields;
    return fields.filter(
      (f) =>
        f.key.toLowerCase().includes(q) ||
        f.schema.title.toLowerCase().includes(q) ||
        (f.schema.description?.toLowerCase().includes(q) ?? false) ||
        f.group.toLowerCase().includes(q)
    );
  }, [fields, query]);

  const groupedFields = useMemo(() => {
    const groups: Array<{ name: string; items: typeof filteredFields }> = [];
    const byName = new Map<string, typeof filteredFields>();
    for (const f of filteredFields) {
      const existing = byName.get(f.group);
      if (existing) {
        existing.push(f);
      } else {
        const list = [f];
        byName.set(f.group, list);
        groups.push({ name: f.group, items: list });
      }
    }
    return groups;
  }, [filteredFields]);

  const triggerSavedFeedback = () => {
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1600);
  };

  return (
    <div data-testid="extension-settings-view" className="space-y-5">
      {/* Toolbar: Search + Modified badge + Save indicator + Reset All */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-testid="ext-settings-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${ext.name} settings...`}
            className="h-8 bg-secondary/40 ps-8 text-xs placeholder:text-muted-foreground/70"
          />
        </div>

        <div className="flex items-center gap-2">
          {modifiedKeys.length > 0 && (
            <Badge
              variant="secondary"
              data-testid="ext-settings-modified-count"
              className="gap-1 border border-blue-500/30 bg-blue-500/10 text-[11px] font-medium text-blue-400"
            >
              {modifiedKeys.length} modified
            </Badge>
          )}

          {isSaving ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Saving...
            </span>
          ) : justSaved ? (
            <span
              data-testid="ext-settings-saved-pill"
              className="inline-flex items-center gap-1 text-[11px] text-emerald-400"
            >
              <Check className="h-3 w-3" />
              Saved
            </span>
          ) : null}

          <Button
            size="sm"
            variant="outline"
            data-testid="ext-settings-reset-all"
            disabled={modifiedKeys.length === 0 || isSaving}
            onClick={async () => {
              await resetAllExtensionSettings(ext.id);
              triggerSavedFeedback();
            }}
            className="h-8 gap-1.5 px-2.5 text-xs"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset All
          </Button>
        </div>
      </div>

      {/* Settings Groups */}
      {groupedFields.length === 0 ? (
        <div className="flex flex-col items-center rounded-lg border border-border/50 bg-secondary/20 px-4 py-8 text-center">
          <SlidersHorizontal className="h-6 w-6 text-muted-foreground/60" />
          <p className="mt-2 text-xs font-medium text-foreground">
            No settings match "{query}"
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Try clearing the filter to view all {fields.length} settings for {ext.name}.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedFields.map((group) => (
            <div key={group.name} className="space-y-2.5">
              <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                {group.name}
              </h3>
              <div className="space-y-2.5">
                {group.items.map((field) => (
                  <SettingRow
                    key={field.key}
                    extensionId={ext.id}
                    settingKey={field.key}
                    prop={field.schema}
                    value={effectiveValues[field.key]}
                    isModified={modifiedSet.has(field.key)}
                    onCommit={async (nextVal) => {
                      const res = await updateExtensionSetting(ext, field.key, nextVal);
                      if (res.ok) triggerSavedFeedback();
                      return res;
                    }}
                    onReset={async () => {
                      await resetExtensionSetting(ext, field.key);
                      triggerSavedFeedback();
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Storage Isolation Footer */}
      <div className="flex items-center justify-between border-t border-border/50 pt-3 text-[11px] text-muted-foreground">
        <span>
          Stored independently in{" "}
          <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[10.5px] text-foreground/85">
            ~/.buz-ide/extension-settings.json
          </code>{" "}
          (isolated from global config.json).
        </span>
        <span className="font-mono text-[10px]">
          {ext.contributes?.configuration ? "Manifest Schema" : "Standard Schema"}
        </span>
      </div>
    </div>
  );
}
