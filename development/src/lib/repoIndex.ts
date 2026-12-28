import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";

export interface RankedFileHit {
  path: string;
  language: string;
  score: number;
  pageRank: number;
  queryScore: number;
  symbolCount: number;
  topSymbols: string[];
  reason: string;
}

export interface RepoIndexStats {
  totalFiles: number;
  totalSymbols: number;
  totalEdges: number;
  languages: Record<string, number>;
  indexedAtMs: number;
  durationMs: number;
  cacheHits: number;
  topFiles: RankedFileHit[];
}

export interface SmartContextResult {
  repoMapText: string;
  estimatedTokens: number;
  tokenBudget: number;
  rankedFiles: RankedFileHit[];
  totalIndexedFiles: number;
  totalIndexedSymbols: number;
  totalEdges: number;
}

export interface PreviewSourceFile {
  path: string;
  content: string;
}

interface ParsedSymbol {
  name: string;
  kind: string;
  line: number;
  signature: string;
}

interface IndexedLocalFile {
  path: string;
  language: string;
  symbols: ParsedSymbol[];
  imports: string[];
  termFreqs: Map<string, number>;
  totalTerms: number;
}

const PAGERANK_DAMPING = 0.85;
const PAGERANK_ITERS = 20;

const CODE_EXT_LANG: Array<[string, string]> = [
  [".rs", "Rust"],
  [".ts", "TypeScript"],
  [".tsx", "TypeScript"],
  [".js", "JavaScript"],
  [".jsx", "JavaScript"],
  [".py", "Python"],
  [".java", "Java"],
  [".go", "Go"],
  [".c", "C"],
  [".h", "C/C++"],
  [".cpp", "C++"],
  [".cs", "C#"],
  [".kt", "Kotlin"],
  [".swift", "Swift"],
  [".rb", "Ruby"],
  [".php", "PHP"],
  [".sql", "SQL"],
];

const STOPWORDS = new Set([
  "const", "let", "var", "return", "true", "false", "null", "none", "self",
  "this", "from", "import", "export", "default", "function", "class", "struct",
  "enum", "trait", "impl", "pub", "async", "await", "string", "number", "boolean",
  "void", "else", "elif", "with", "into", "that", "have", "what", "when", "where",
  "which", "about", "there", "their",
]);

const SYMBOL_RULES: Array<[string, string]> = [
  ["pub async fn ", "fn"],
  ["pub fn ", "fn"],
  ["async fn ", "fn"],
  ["fn ", "fn"],
  ["pub struct ", "struct"],
  ["struct ", "struct"],
  ["pub enum ", "enum"],
  ["enum ", "enum"],
  ["pub trait ", "trait"],
  ["trait ", "trait"],
  ["impl ", "impl"],
  ["export default async function ", "function"],
  ["export default function ", "function"],
  ["export async function ", "function"],
  ["export function ", "function"],
  ["export default class ", "class"],
  ["export class ", "class"],
  ["export interface ", "interface"],
  ["export type ", "type"],
  ["export enum ", "enum"],
  ["export const ", "const"],
  ["async function ", "function"],
  ["function ", "function"],
  ["class ", "class"],
  ["interface ", "interface"],
  ["type ", "type"],
  ["async def ", "def"],
  ["def ", "def"],
  ["func ", "func"],
  ["public class ", "class"],
  ["public interface ", "interface"],
  ["public record ", "record"],
];

export function detectCodeLanguage(path: string): string | null {
  const lower = path.toLowerCase();
  for (const [ext, lang] of CODE_EXT_LANG) {
    if (lower.endsWith(ext)) return lang;
  }
  return null;
}

export function tokenizeIdentifiers(text: string): string[] {
  const out: string[] = [];
  const rawMatches = text.match(/[A-Za-z0-9_]{2,}/g) ?? [];
  for (const raw of rawMatches) {
    const lower = raw.toLowerCase();
    if (!STOPWORDS.has(lower)) out.push(lower);
    for (const part of raw.split("_")) {
      if (part.length < 2) continue;
      const camelParts = part.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" ");
      for (const cp of camelParts) {
        const cLow = cp.toLowerCase();
        if (cLow.length >= 2 && cLow !== lower && !STOPWORDS.has(cLow)) {
          out.push(cLow);
        }
      }
    }
  }
  return out;
}

function extractImportTarget(line: string): string | null {
  const quoted = line.match(/["']([^"']+)["']/);
  if (quoted?.[1]) return quoted[1].trim();
  if (line.startsWith("use ")) {
    return line.slice(4).replace(/;$/, "").trim() || null;
  }
  if (line.startsWith("from ")) {
    const mod = line.slice(5).trim().split(/\s+/)[0];
    return mod || null;
  }
  return null;
}

export function parseSourceFile(path: string, content: string): IndexedLocalFile | null {
  const language = detectCodeLanguage(path);
  if (!language) return null;

  const symbols: ParsedSymbol[] = [];
  const imports: string[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (
      !trimmed ||
      trimmed.startsWith("//") ||
      (trimmed.startsWith("#") && !trimmed.startsWith("#include")) ||
      trimmed.startsWith("/*") ||
      trimmed.startsWith("*")
    ) {
      continue;
    }

    if (
      trimmed.startsWith("import ") ||
      trimmed.startsWith("from ") ||
      trimmed.startsWith("use ") ||
      trimmed.startsWith("#include ") ||
      trimmed.includes("require(")
    ) {
      const target = extractImportTarget(trimmed);
      if (target) imports.push(target);
    }

    const leadingSpaces = rawLine.length - rawLine.trimStart().length;
    if (leadingSpaces > 4 || trimmed.length > 160) continue;

    if (symbols.length < 40) {
      for (const [prefix, kind] of SYMBOL_RULES) {
        if (trimmed.startsWith(prefix)) {
          const rest = trimmed.slice(prefix.length).trimStart();
          const m = rest.match(/^[A-Za-z0-9_]{2,}/);
          if (m) {
            symbols.push({
              name: m[0],
              kind,
              line: i + 1,
              signature: trimmed.slice(0, 100),
            });
          }
          break;
        }
      }
    }
  }

  const termFreqs = new Map<string, number>();
  let totalTerms = 0;
  for (const tok of tokenizeIdentifiers(content)) {
    termFreqs.set(tok, (termFreqs.get(tok) ?? 0) + 1);
    totalTerms++;
    if (totalTerms >= 6000) break;
  }

  return { path: path.replace(/\\/g, "/"), language, symbols, imports, termFreqs, totalTerms };
}

function fileStemKey(relPath: string): string {
  const fname = relPath.replace(/\\/g, "/").split("/").pop() ?? relPath;
  const dot = fname.lastIndexOf(".");
  return (dot > 0 ? fname.slice(0, dot) : fname).toLowerCase();
}

function buildLocalGraph(files: IndexedLocalFile[]): {
  adj: Array<Array<[number, number]>>;
  totalEdges: number;
} {
  const stemToIdx = new Map<string, number[]>();
  const symToIdx = new Map<string, number[]>();

  files.forEach((f, idx) => {
    const stem = fileStemKey(f.path);
    if (stem.length >= 3 && stem !== "index" && stem !== "mod" && stem !== "main") {
      const list = stemToIdx.get(stem) ?? [];
      list.push(idx);
      stemToIdx.set(stem, list);
    }
    for (const s of f.symbols) {
      const low = s.name.toLowerCase();
      if (low.length >= 4 && !STOPWORDS.has(low)) {
        const list = symToIdx.get(low) ?? [];
        if (list.length <= 5 && !list.includes(idx)) {
          list.push(idx);
          symToIdx.set(low, list);
        }
      }
    }
  });

  const adj: Array<Array<[number, number]>> = [];
  let totalEdges = 0;

  files.forEach((f, srcIdx) => {
    const weights = new Map<number, number>();
    for (const imp of f.imports) {
      const parts = imp.split(/[/:.]+/).filter((p) => p && !["ts", "tsx", "js", "rs", "py"].includes(p));
      const tail = (parts[parts.length - 1] ?? "").toLowerCase();
      for (const dst of stemToIdx.get(tail) ?? []) {
        if (dst !== srcIdx) weights.set(dst, (weights.get(dst) ?? 0) + 3.0);
      }
    }
    for (const term of f.termFreqs.keys()) {
      for (const dst of symToIdx.get(term) ?? []) {
        if (dst !== srcIdx) {
          const cur = weights.get(dst) ?? 0;
          if (cur < 8.0) weights.set(dst, cur + 1.0);
        }
      }
    }
    const edges = Array.from(weights.entries());
    totalEdges += edges.length;
    adj.push(edges);
  });

  return { adj, totalEdges };
}

function computePersonalizedPageRank(
  adj: Array<Array<[number, number]>>,
  personalization: number[]
): number[] {
  const n = adj.length;
  if (n === 0) return [];
  const pSum = personalization.reduce((a, b) => a + b, 0);
  const p = pSum > 0 ? personalization.map((v) => v / pSum) : Array(n).fill(1 / n);
  let rank = [...p];
  const outSums = adj.map((edges) => edges.reduce((acc, [, w]) => acc + w, 0));

  for (let iter = 0; iter < PAGERANK_ITERS; iter++) {
    const next = Array(n).fill(0);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      if (outSums[i] <= 0) {
        dangling += rank[i];
      } else {
        const share = rank[i] / outSums[i];
        for (const [dst, w] of adj[i]) {
          next[dst] += PAGERANK_DAMPING * share * w;
        }
      }
    }
    for (let i = 0; i < n; i++) {
      next[i] += (1 - PAGERANK_DAMPING) * p[i] + PAGERANK_DAMPING * dangling * p[i];
    }
    rank = next;
  }
  return rank;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Pure TypeScript Smart Context & Repo Map engine (mirrors Rust `repo_index.rs`
 * for Browser Preview and deterministic Vitest verification).
 */
export function buildAndQueryLocalSmartContext(
  sourceFiles: PreviewSourceFile[],
  options: {
    query?: string;
    activeFile?: string | null;
    openFiles?: string[];
    tokenBudget?: number;
  } = {}
): { stats: RepoIndexStats; result: SmartContextResult } {
  const t0 = Date.now();
  const parsed = sourceFiles
    .map((f) => parseSourceFile(f.path, f.content))
    .filter((f): f is IndexedLocalFile => f !== null)
    .sort((a, b) => a.path.localeCompare(b.path));

  const { adj, totalEdges } = buildLocalGraph(parsed);
  const n = parsed.length;
  const queryTerms = Array.from(new Set(tokenizeIdentifiers(options.query ?? "")));

  const docFreq = new Map<string, number>();
  let totalDocTerms = 0;
  for (const f of parsed) {
    totalDocTerms += f.totalTerms;
    for (const qt of queryTerms) {
      if (f.termFreqs.has(qt)) docFreq.set(qt, (docFreq.get(qt) ?? 0) + 1);
    }
  }
  const avgDl = Math.max(1, totalDocTerms / Math.max(1, n));
  const normActive = options.activeFile?.replace(/\\/g, "/") ?? null;
  const openSet = new Set((options.openFiles ?? []).map((p) => p.replace(/\\/g, "/")));

  const personalization = Array(n).fill(1.0);
  const queryScores = Array(n).fill(0.0);
  const reasons = Array(n).fill("Architectural hub");

  parsed.forEach((f, i) => {
    const lowPath = f.path.toLowerCase();
    if (normActive && f.path === normActive) {
      personalization[i] += 5.0;
      reasons[i] = "Active editor file";
    } else if (openSet.has(f.path)) {
      personalization[i] += 2.5;
      reasons[i] = "Open editor tab";
    }

    if (queryTerms.length > 0) {
      let bm25 = 0;
      let symHits = 0;
      let pathHits = 0;
      for (const qt of queryTerms) {
        if (lowPath.includes(qt)) pathHits++;
        if (f.symbols.some((s) => s.name.toLowerCase().includes(qt))) symHits++;
        const tf = f.termFreqs.get(qt) ?? 0;
        if (tf > 0) {
          const df = docFreq.get(qt) ?? 1;
          const idf = Math.max(0.1, Math.log((n - df + 0.5) / (df + 0.5) + 1));
          const dl = Math.max(1, f.totalTerms);
          bm25 += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (dl / avgDl)));
        }
      }
      const qScore = bm25 + symHits * 4.5 + pathHits * 2.5;
      queryScores[i] = qScore;
      if (qScore > 0) {
        personalization[i] += Math.min(12.0, qScore);
        reasons[i] =
          symHits > 0
            ? "Matches query symbol"
            : pathHits > 0
            ? "Matches query path"
            : "BM25 content match";
      }
    }
  });

  const pr = computePersonalizedPageRank(adj, personalization);
  const maxPr = Math.max(1e-9, ...pr);
  const maxQ = Math.max(1.0, ...queryScores);

  const ranked: RankedFileHit[] = parsed
    .map((f, i) => {
      const prNorm = pr[i] / maxPr;
      const qNorm = queryTerms.length > 0 ? queryScores[i] / maxQ : 0;
      const combined = queryTerms.length > 0 ? 0.45 * prNorm + 0.55 * qNorm : prNorm;
      return {
        path: f.path,
        language: f.language,
        score: Math.round(combined * 1000) / 1000,
        pageRank: Math.round(prNorm * 1000) / 1000,
        queryScore: Math.round(qNorm * 1000) / 1000,
        symbolCount: f.symbols.length,
        topSymbols: f.symbols.slice(0, 4).map((s) => s.name),
        reason: reasons[i],
      };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  const byPath = new Map(parsed.map((f) => [f.path, f]));
  const budget = Math.min(6000, Math.max(250, options.tokenBudget ?? 1200));
  const maxSyms = budget >= 1600 ? 14 : 9;

  const renderCount = (count: number) => {
    let out = "";
    for (const hit of ranked.slice(0, count)) {
      const f = byPath.get(hit.path);
      if (!f) continue;
      out += `${f.path} (${f.language})\n`;
      for (const s of f.symbols.slice(0, maxSyms)) {
        out += `  L${s.line}: ${s.signature}\n`;
      }
      if (f.symbols.length > maxSyms) {
        out += `  ⋮ (+${f.symbols.length - maxSyms} more symbols)\n`;
      }
    }
    return out;
  };

  let repoMapText = "(No indexed source files in workspace)";
  if (ranked.length > 0) {
    let lo = 1;
    let hi = Math.min(ranked.length, 80);
    let bestCount = 1;
    let bestText = renderCount(1);
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const cand = renderCount(mid);
      if (estimateTokens(cand) <= budget) {
        bestCount = mid;
        bestText = cand;
        lo = mid + 1;
      } else {
        if (mid === 1) break;
        hi = mid - 1;
      }
    }
    if (bestCount < ranked.length) {
      bestText += `⋮ (${ranked.length - bestCount} more indexed files omitted to fit ~${budget} token budget)\n`;
    }
    repoMapText = bestText;
  }

  const languages: Record<string, number> = {};
  let totalSymbols = 0;
  for (const f of parsed) {
    languages[f.language] = (languages[f.language] ?? 0) + 1;
    totalSymbols += f.symbols.length;
  }

  const stats: RepoIndexStats = {
    totalFiles: parsed.length,
    totalSymbols,
    totalEdges,
    languages,
    indexedAtMs: Date.now(),
    durationMs: Math.max(1, Date.now() - t0),
    cacheHits: 0,
    topFiles: ranked.slice(0, 8),
  };

  const result: SmartContextResult = {
    repoMapText,
    estimatedTokens: estimateTokens(repoMapText),
    tokenBudget: budget,
    rankedFiles: ranked.slice(0, 15),
    totalIndexedFiles: parsed.length,
    totalIndexedSymbols: totalSymbols,
    totalEdges,
  };

  return { stats, result };
}

export async function ipcBuildRepoIndex(
  workspacePath: string,
  previewFiles: PreviewSourceFile[] = []
): Promise<RepoIndexStats> {
  if (!isTauriRuntime()) {
    return buildAndQueryLocalSmartContext(previewFiles).stats;
  }
  return invoke<RepoIndexStats>("repo_index_build", { workspacePath });
}

export async function ipcQuerySmartContext(
  workspacePath: string,
  params: {
    query: string;
    activeFile: string | null;
    openFiles: string[];
    tokenBudget: number;
    previewFiles?: PreviewSourceFile[];
  }
): Promise<SmartContextResult> {
  if (!isTauriRuntime()) {
    return buildAndQueryLocalSmartContext(params.previewFiles ?? [], {
      query: params.query,
      activeFile: params.activeFile,
      openFiles: params.openFiles,
      tokenBudget: params.tokenBudget,
    }).result;
  }
  return invoke<SmartContextResult>("repo_index_query", {
    workspacePath,
    query: params.query,
    activeFile: params.activeFile,
    openFiles: params.openFiles,
    tokenBudget: params.tokenBudget,
  });
}
