import { ExtensionEntry, filterExtensions } from "@/lib/extensions";
import {
  getExtensionFilterBucket,
  isBuiltInDefaultPlugin,
} from "@/lib/marketplaceSections";

/**
 * Priority rank for the top 6 core languages in Step 1 of Onboarding.
 * Any additional languages published to the GitHub Marketplace appear
 * directly below these 6 in alphabetical order.
 */
const PINNED_LANGUAGE_RANK: Record<string, number> = {
  python: 0,
  c: 1,
  cpp: 1,
  "c++": 1,
  mingw: 1,
  java: 2,
  nodejs: 3,
  node: 3,
  javascript: 3,
  typescript: 3,
  rust: 4,
  go: 5,
  golang: 5,
};

function getLanguagePriorityRank(ext: ExtensionEntry): number {
  const id = ext.id.trim().toLowerCase();
  if (id in PINNED_LANGUAGE_RANK) return PINNED_LANGUAGE_RANK[id];
  return 100;
}

/**
 * Returns live GitHub Marketplace languages with the top 6 core languages
 * pinned at the top and any newer GitHub languages sorted below them.
 */
export function getOnboardingLanguages(
  entries: ExtensionEntry[],
  query = ""
): ExtensionEntry[] {
  const languages = entries
    .filter((ext) => getExtensionFilterBucket(ext) === "language")
    .slice()
    .sort((a, b) => {
      const rankDiff = getLanguagePriorityRank(a) - getLanguagePriorityRank(b);
      if (rankDiff !== 0) return rankDiff;
      return a.name.localeCompare(b.name);
    });

  return filterExtensions(languages, query);
}

/**
 * Returns live GitHub Marketplace non-language extensions and optional plugins,
 * strictly excluding built-in default plugins bundled with Buz IDE (e.g. Live Preview).
 */
export function getOnboardingExtensions(
  entries: ExtensionEntry[],
  query = ""
): ExtensionEntry[] {
  const extensions = entries.filter(
    (ext) =>
      getExtensionFilterBucket(ext) !== "language" &&
      !isBuiltInDefaultPlugin(ext)
  );

  return filterExtensions(extensions, query);
}
