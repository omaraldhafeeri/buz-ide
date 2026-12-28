import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";
import type {
  ExtensionConfigurationSchema,
  ExtensionEntry,
  ExtensionSettingProperty,
  ExtensionSettingValue,
} from "@/lib/extensions";

const BROWSER_STORAGE_KEY = "buz.extensionSettings.v1";

export type ExtensionSettingsValues = Record<string, ExtensionSettingValue>;
export type AllExtensionSettingsMap = Record<string, ExtensionSettingsValues>;

export interface ResolvedSettingField {
  key: string;
  schema: ExtensionSettingProperty;
  order: number;
  group: string;
}

export interface SettingValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Generates a practical default configuration schema for toolchain/language
 * extensions that do not yet declare `contributes.configuration` in their manifest.
 */
export function buildDefaultExtensionSchema(
  ext: ExtensionEntry
): ExtensionConfigurationSchema {
  const isLanguage = ext.category.trim().toLowerCase() === "language";
  const primaryBinary = ext.detect?.binaries?.[0] ?? ext.id;
  const properties: Record<string, ExtensionSettingProperty> = {
    enabled: {
      type: "boolean",
      title: `Enable ${ext.name}`,
      description: `Activate ${ext.name} integration in Buz IDE workspace and terminal sessions.`,
      default: true,
      group: "General",
      order: 1,
    },
    runtimeSource: {
      type: "enum",
      title: "Runtime Source Priority",
      description:
        "Choose whether Buz IDE prefers its isolated portable copy or a pre-installed system binary.",
      default: "auto",
      enum: ["auto", "buz-portable", "system"],
      enumDescriptions: [
        "Auto (prefer Buz portable install, fallback to system PATH)",
        "Buz Portable only (isolated ~/.buz-ide toolchain)",
        "System PATH only (use machine-installed binary)",
      ],
      group: "Runtime",
      order: 2,
    },
    customBinaryPath: {
      type: "string",
      title: "Custom Binary Path",
      description: `Optional explicit path to the '${primaryBinary}' executable. Leave blank to auto-detect.`,
      default: "",
      placeholder: `/path/to/${primaryBinary}`,
      group: "Runtime",
      order: 3,
    },
  };

  if (isLanguage || Object.keys(ext.run_commands ?? {}).length > 0) {
    properties.extraRunArgs = {
      type: "string",
      title: "Extra Run Arguments",
      description:
        "Additional CLI flags appended when running files with this extension's Quick Run command.",
      default: "",
      placeholder: "--verbose",
      group: "Execution",
      order: 4,
    };
    properties.runTimeoutSeconds = {
      type: "number",
      title: "Run Timeout (Seconds)",
      description:
        "Maximum execution time in seconds for automated tasks (0 disables the timeout).",
      default: 60,
      minimum: 0,
      maximum: 3600,
      step: 5,
      group: "Execution",
      order: 5,
    };
    properties.autoEnableLsp = {
      type: "boolean",
      title: "Auto-Start Language Server (LSP)",
      description:
        "Automatically start diagnostics, hover, and completions when opening matching files.",
      default: true,
      group: "Intelligence",
      order: 6,
    };
  }

  properties.extraEnv = {
    type: "array",
    title: "Environment Variables",
    description:
      "Extra KEY=VALUE pairs injected into terminal and run commands for this extension.",
    default: [],
    placeholder: "DEBUG=1",
    group: "Environment",
    order: 7,
  };

  return {
    title: `${ext.name} Settings`,
    properties,
  };
}

/**
 * Resolves the effective configuration schema for an extension:
 * uses `ext.contributes.configuration` when provided, otherwise falls back
 * to the standard built-in schema so every extension has a dedicated Settings UI.
 */
export function resolveExtensionSettingsSchema(
  ext: ExtensionEntry
): ExtensionConfigurationSchema {
  const declared = ext.contributes?.configuration;
  if (declared && declared.properties && Object.keys(declared.properties).length > 0) {
    return {
      title: declared.title || `${ext.name} Settings`,
      properties: declared.properties,
    };
  }
  return buildDefaultExtensionSchema(ext);
}

/**
 * Returns sorted setting fields for deterministic UI rendering.
 */
export function getOrderedSettingFields(
  schema: ExtensionConfigurationSchema
): ResolvedSettingField[] {
  return Object.entries(schema.properties)
    .map(([key, prop], index) => ({
      key,
      schema: prop,
      order: typeof prop.order === "number" ? prop.order : 100 + index,
      group: prop.group?.trim() || "General",
    }))
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}

/**
 * Extracts schema defaults into a plain settings map.
 */
export function getDefaultSettingsForSchema(
  schema: ExtensionConfigurationSchema
): ExtensionSettingsValues {
  const out: ExtensionSettingsValues = {};
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (Array.isArray(prop.default)) {
      out[key] = [...prop.default];
    } else {
      out[key] = prop.default;
    }
  }
  return out;
}

/**
 * Merges saved user overrides on top of schema defaults.
 */
export function resolveEffectiveSettings(
  schema: ExtensionConfigurationSchema,
  saved?: ExtensionSettingsValues | null
): ExtensionSettingsValues {
  const defaults = getDefaultSettingsForSchema(schema);
  if (!saved) return defaults;
  const merged: ExtensionSettingsValues = { ...defaults };
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (key in saved && saved[key] !== undefined) {
      const candidate = saved[key];
      if (validateSettingValue(prop, candidate).valid) {
        merged[key] = Array.isArray(candidate) ? [...candidate] : candidate;
      }
    }
  }
  return merged;
}

export function valuesEqual(
  a: ExtensionSettingValue | undefined,
  b: ExtensionSettingValue | undefined
): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => item === b[idx]);
  }
  return false;
}

/**
 * Returns the list of setting keys whose current effective value differs from the schema default.
 */
export function getModifiedSettingKeys(
  schema: ExtensionConfigurationSchema,
  saved?: ExtensionSettingsValues | null
): string[] {
  if (!saved) return [];
  const modified: string[] = [];
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (key in saved && !valuesEqual(saved[key], prop.default)) {
      modified.push(key);
    }
  }
  return modified;
}

/**
 * Validates a single setting value against its schema definition.
 */
export function validateSettingValue(
  prop: ExtensionSettingProperty,
  value: ExtensionSettingValue
): SettingValidationResult {
  switch (prop.type) {
    case "boolean":
      if (typeof value !== "boolean") {
        return { valid: false, error: "Expected a boolean (true/false) value." };
      }
      return { valid: true };

    case "string":
      if (typeof value !== "string") {
        return { valid: false, error: "Expected a text string." };
      }
      if (prop.pattern) {
        try {
          const re = new RegExp(prop.pattern);
          if (value.length > 0 && !re.test(value)) {
            return {
              valid: false,
              error: `Value must match pattern ${prop.pattern}.`,
            };
          }
        } catch {
          // Ignore malformed regex in third-party schema
        }
      }
      return { valid: true };

    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return { valid: false, error: "Expected a valid finite number." };
      }
      if (typeof prop.minimum === "number" && value < prop.minimum) {
        return {
          valid: false,
          error: `Value must be at least ${prop.minimum}.`,
        };
      }
      if (typeof prop.maximum === "number" && value > prop.maximum) {
        return {
          valid: false,
          error: `Value must be at most ${prop.maximum}.`,
        };
      }
      return { valid: true };
    }

    case "enum": {
      if (typeof value !== "string") {
        return { valid: false, error: "Expected a valid option." };
      }
      const allowed = prop.enum ?? [];
      if (allowed.length > 0 && !allowed.includes(value)) {
        return {
          valid: false,
          error: `Must be one of: ${allowed.join(", ")}.`,
        };
      }
      return { valid: true };
    }

    case "array": {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
        return { valid: false, error: "Expected a list of text items." };
      }
      return { valid: true };
    }

    default:
      return { valid: false, error: "Unsupported setting type." };
  }
}

/**
 * Strips keys that equal the schema default so `~/.buz-ide/extension-settings.json`
 * stays minimal and clean (only storing user overrides, just like VS Code).
 */
export function compactSettingsOverrides(
  schema: ExtensionConfigurationSchema,
  values: ExtensionSettingsValues
): ExtensionSettingsValues {
  const overrides: ExtensionSettingsValues = {};
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (key in values && !valuesEqual(values[key], prop.default)) {
      overrides[key] = Array.isArray(values[key])
        ? [...(values[key] as string[])]
        : values[key];
    }
  }
  return overrides;
}

let memoryFallbackStorage: AllExtensionSettingsMap = {};

export function clearBrowserExtensionSettingsCache(): void {
  memoryFallbackStorage = {};
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.removeItem(BROWSER_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

function readBrowserStorage(): AllExtensionSettingsMap {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      const raw = globalThis.localStorage.getItem(BROWSER_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as AllExtensionSettingsMap;
      }
      return {};
    }
  } catch {
    // Fall through to in-memory fallback
  }
  return JSON.parse(JSON.stringify(memoryFallbackStorage)) as AllExtensionSettingsMap;
}

function writeBrowserStorage(all: AllExtensionSettingsMap): void {
  memoryFallbackStorage = JSON.parse(JSON.stringify(all)) as AllExtensionSettingsMap;
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      globalThis.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(all));
    }
  } catch {
    // Ignore quota/storage errors
  }
}

export async function loadAllExtensionSettings(): Promise<AllExtensionSettingsMap> {
  if (!isTauriRuntime()) {
    return readBrowserStorage();
  }
  return invoke<AllExtensionSettingsMap>("extensions_get_all_settings");
}

export async function saveExtensionSettings(
  id: string,
  settings: ExtensionSettingsValues
): Promise<ExtensionSettingsValues> {
  if (!isTauriRuntime()) {
    const all = readBrowserStorage();
    if (Object.keys(settings).length === 0) {
      delete all[id];
    } else {
      all[id] = settings;
    }
    writeBrowserStorage(all);
    return settings;
  }
  return invoke<ExtensionSettingsValues>("extensions_set_settings", {
    id,
    settings,
  });
}

export async function resetExtensionSettingsRemote(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    const all = readBrowserStorage();
    delete all[id];
    writeBrowserStorage(all);
    return;
  }
  await invoke("extensions_reset_settings", { id });
}
