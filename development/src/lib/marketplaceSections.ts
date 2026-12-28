import {
  ExtensionEntry,
  ExtensionStatus,
  formatCategoryLabel,
} from "@/lib/extensions";

export type MarketplaceCategoryFilter = "all" | "language" | "agent" | "theme" | "tool";

export type ExtensionSectionKind = "installed" | "builtin" | "marketplace";

export interface MarketplaceExtensionItem {
  ext: ExtensionEntry;
  section: ExtensionSectionKind;
  isPlugin: boolean;
  isBuiltInDefault: boolean;
  isOptionalMarketplacePlugin: boolean;
  isCustomPlugin: boolean;
  isInstalled: boolean;
  isEnabled: boolean;
  buzInstalled: boolean;
  systemDetected: boolean;
  filterBucket: Exclude<MarketplaceCategoryFilter, "all">;
  typeBadge: string;
}

export interface PartitionedMarketplaceSections {
  installed: MarketplaceExtensionItem[];
  builtIn: MarketplaceExtensionItem[];
  marketplace: MarketplaceExtensionItem[];
}

export function isBuiltInDefaultPlugin(ext: ExtensionEntry): boolean {
  return Boolean(ext.is_plugin && ext.builtin_plugin && ext.default_enabled !== false);
}

export function isOptionalMarketplacePlugin(ext: ExtensionEntry): boolean {
  return Boolean(ext.is_plugin && ext.default_enabled === false);
}

export function isCustomUserPlugin(ext: ExtensionEntry): boolean {
  return Boolean(ext.is_plugin && !ext.builtin_plugin && ext.default_enabled !== false);
}

export function getExtensionFilterBucket(
  ext: ExtensionEntry
): Exclude<MarketplaceCategoryFilter, "all"> {
  const cat = (ext.category || "").trim().toLowerCase();
  if (cat === "agent" || (ext.contributes?.agentModes?.length ?? 0) > 0) {
    return "agent";
  }
  if (cat === "theme" || (ext.contributes?.themes?.length ?? 0) > 0) {
    return "theme";
  }
  if (cat === "language") {
    return "language";
  }
  return "tool";
}

export function getExtensionTypeBadge(ext: ExtensionEntry): string {
  const cat = (ext.category || "").trim().toLowerCase();
  if (cat === "agent" || (ext.contributes?.agentModes?.length ?? 0) > 0) {
    return "Agent";
  }
  if (cat === "theme") {
    return "Theme";
  }
  if (cat === "language") {
    return "Language";
  }
  if (ext.is_plugin) {
    return "UI Tool";
  }
  return formatCategoryLabel(ext.category);
}

export function filterByMarketplaceCategory(
  extensions: ExtensionEntry[],
  category: MarketplaceCategoryFilter
): ExtensionEntry[] {
  if (category === "all") return extensions;
  return extensions.filter((ext) => getExtensionFilterBucket(ext) === category);
}

/**
 * Classifies every extension & plug-in into three unambiguous sidebar sections:
 * 1. `builtIn`: Built-in default plug-ins shipped with Buz IDE (e.g. Live Preview).
 *    Disabling them keeps them in `builtIn` with `isEnabled: false` so they never
 *    vanish into Marketplace.
 * 2. `installed`: User-installed toolchains (Buz or System), custom/Creator plug-ins
 *    (staying here even when disabled), and optional Marketplace plug-ins that the
 *    user has explicitly installed.
 * 3. `marketplace`: All not-yet-installed toolchains and optional plug-ins,
 *    always displaying an "Install" action rather than "Enable".
 */
export function partitionExtensionsForSidebar(
  extensions: ExtensionEntry[],
  statuses: Record<string, ExtensionStatus>,
  isPluginEnabled: (id: string) => boolean
): PartitionedMarketplaceSections {
  const installed: MarketplaceExtensionItem[] = [];
  const builtIn: MarketplaceExtensionItem[] = [];
  const marketplace: MarketplaceExtensionItem[] = [];

  for (const ext of extensions) {
    const isPlugin = Boolean(ext.is_plugin);
    const builtInDefault = isBuiltInDefaultPlugin(ext);
    const optionalPlugin = isOptionalMarketplacePlugin(ext);
    const customPlugin = isCustomUserPlugin(ext);
    const filterBucket = getExtensionFilterBucket(ext);
    const typeBadge = getExtensionTypeBadge(ext);

    if (isPlugin) {
      const enabled = isPluginEnabled(ext.id);
      if (builtInDefault) {
        builtIn.push({
          ext,
          section: "builtin",
          isPlugin: true,
          isBuiltInDefault: true,
          isOptionalMarketplacePlugin: false,
          isCustomPlugin: false,
          isInstalled: true,
          isEnabled: enabled,
          buzInstalled: false,
          systemDetected: false,
          filterBucket,
          typeBadge,
        });
      } else if (customPlugin) {
        installed.push({
          ext,
          section: "installed",
          isPlugin: true,
          isBuiltInDefault: false,
          isOptionalMarketplacePlugin: false,
          isCustomPlugin: true,
          isInstalled: true,
          isEnabled: enabled,
          buzInstalled: false,
          systemDetected: false,
          filterBucket,
          typeBadge,
        });
      } else if (optionalPlugin && enabled) {
        installed.push({
          ext,
          section: "installed",
          isPlugin: true,
          isBuiltInDefault: false,
          isOptionalMarketplacePlugin: true,
          isCustomPlugin: false,
          isInstalled: true,
          isEnabled: true,
          buzInstalled: false,
          systemDetected: false,
          filterBucket,
          typeBadge,
        });
      } else {
        marketplace.push({
          ext,
          section: "marketplace",
          isPlugin: true,
          isBuiltInDefault: false,
          isOptionalMarketplacePlugin: true,
          isCustomPlugin: false,
          isInstalled: false,
          isEnabled: false,
          buzInstalled: false,
          systemDetected: false,
          filterBucket,
          typeBadge,
        });
      }
      continue;
    }

    const st = statuses[ext.id];
    const buzInstalled = Boolean(st?.buz_installed);
    const systemDetected = Boolean(st?.system_detected);
    const isInstalled = buzInstalled || systemDetected;

    const item: MarketplaceExtensionItem = {
      ext,
      section: isInstalled ? "installed" : "marketplace",
      isPlugin: false,
      isBuiltInDefault: false,
      isOptionalMarketplacePlugin: false,
      isCustomPlugin: false,
      isInstalled,
      isEnabled: isInstalled,
      buzInstalled,
      systemDetected,
      filterBucket,
      typeBadge,
    };

    if (isInstalled) {
      installed.push(item);
    } else {
      marketplace.push(item);
    }
  }

  return { installed, builtIn, marketplace };
}

export function shouldSectionBeOpen(
  userToggle: boolean,
  hasActiveSearch: boolean,
  itemCount: number
): boolean {
  if (hasActiveSearch && itemCount > 0) return true;
  return userToggle;
}
