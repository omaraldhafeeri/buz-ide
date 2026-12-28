import { describe, expect, it } from "vitest";
import {
  buildAndQueryLocalSmartContext,
  parseSourceFile,
  type PreviewSourceFile,
} from "@/lib/repoIndex";

const SAMPLE_REPO: PreviewSourceFile[] = [
  {
    path: "src/auth.ts",
    content: [
      "export interface AuthSession { userId: string; role: string; }",
      "export function verifyJwtToken(token: string): boolean { return token.length > 10; }",
      "export function issueSessionCookie(userId: string): string { return userId; }",
    ].join("\n"),
  },
  {
    path: "src/api.ts",
    content: [
      "import { verifyJwtToken } from './auth';",
      "export async function handleApiRequest(token: string) { return verifyJwtToken(token); }",
    ].join("\n"),
  },
  {
    path: "src/middleware.ts",
    content: [
      "import { verifyJwtToken, issueSessionCookie } from './auth';",
      "export function requireAuth(token: string) { return verifyJwtToken(token) ? issueSessionCookie('u1') : null; }",
    ].join("\n"),
  },
  {
    path: "src/billing.ts",
    content: [
      "export function calculateInvoiceTax(amount: number) { return amount * 0.15; }",
      "export function formatSarCurrency(val: number) { return `${val} SAR`; }",
    ].join("\n"),
  },
  {
    path: "src-tauri/src/runner.rs",
    content: [
      "pub struct RunnerConfig { pub timeout_ms: u64 }",
      "pub async fn execute_pipeline(cfg: &RunnerConfig) -> bool { cfg.timeout_ms > 0 }",
    ].join("\n"),
  },
];

describe("repoIndex (Smart Context & Repo Map v2.0)", () => {
  it("extracts multi-language symbols and import targets accurately", () => {
    const parsedTs = parseSourceFile("src/middleware.ts", SAMPLE_REPO[2].content);
    expect(parsedTs?.language).toBe("TypeScript");
    expect(parsedTs?.imports).toContain("./auth");
    expect(parsedTs?.symbols.map((s) => s.name)).toContain("requireAuth");

    const parsedRs = parseSourceFile("src-tauri/src/runner.rs", SAMPLE_REPO[4].content);
    expect(parsedRs?.language).toBe("Rust");
    expect(parsedRs?.symbols.map((s) => s.name)).toEqual(["RunnerConfig", "execute_pipeline"]);
  });

  it("ranks the most-imported architectural hub #1 via PageRank when no query is provided", () => {
    const { stats, result } = buildAndQueryLocalSmartContext(SAMPLE_REPO);
    expect(stats.totalFiles).toBe(5);
    expect(stats.totalEdges).toBeGreaterThanOrEqual(2);
    expect(result.rankedFiles[0].path).toBe("src/auth.ts");
    expect(result.repoMapText).toContain("src/auth.ts (TypeScript)");
    expect(result.repoMapText).toContain("verifyJwtToken");
  });

  it("boosts query-matching symbol definitions to #1 via BM25 + exact symbol scoring", () => {
    const { result } = buildAndQueryLocalSmartContext(SAMPLE_REPO, {
      query: "How does calculateInvoiceTax compute VAT?",
    });
    expect(result.rankedFiles[0].path).toBe("src/billing.ts");
    expect(result.rankedFiles[0].reason).toBe("Matches query symbol");
  });

  it("personalizes PageRank toward the active open editor file", () => {
    const { result } = buildAndQueryLocalSmartContext(SAMPLE_REPO, {
      activeFile: "src-tauri/src/runner.rs",
    });
    expect(result.rankedFiles[0].path).toBe("src-tauri/src/runner.rs");
    expect(result.rankedFiles[0].reason).toBe("Active editor file");
  });

  it("fits large repositories cleanly into a tight token budget via binary search", () => {
    const largeRepo: PreviewSourceFile[] = Array.from({ length: 40 }, (_, i) => ({
      path: `src/module_${i}.ts`,
      content: Array.from(
        { length: 8 },
        (__, j) => `export function handler_${i}_${j}(input: string): string { return input; }`
      ).join("\n"),
    }));
    const { result } = buildAndQueryLocalSmartContext(largeRepo, {
      tokenBudget: 350,
    });
    expect(result.estimatedTokens).toBeLessThanOrEqual(380);
    expect(result.repoMapText).toContain("more indexed files omitted");
  });
});
