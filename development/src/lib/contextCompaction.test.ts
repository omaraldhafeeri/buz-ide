import { describe, expect, it } from "vitest";
import {
  compactChatMessages,
  computeContextMetrics,
  estimateTokens,
  findSafeCutIndex,
  formatTokenCount,
  resolveModelContextWindow,
  type CompactableMessage,
} from "./contextCompaction";

function makeCodeBlock(lines: number): string {
  return (
    "```ts\n" +
    Array.from({ length: lines }, (_, i) => `const item_${i} = processValue(${i});`).join("\n") +
    "\n```"
  );
}

describe("contextCompaction", () => {
  it("estimates higher token density for Arabic and code punctuation than plain English", () => {
    const english = "hello world simple text message here today";
    const arabic = "مرحبا بالعالم نص عربي بسيط للاختبار اليوم";
    const denseCode = "const x = fn({a:[1,2],b:{c:d=>e!==f}});";

    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens(arabic)).toBeGreaterThan(estimateTokens(english));
    expect(estimateTokens(denseCode)).toBeGreaterThan(estimateTokens(english));
  });

  it("resolves realistic local Ollama context limits vs cloud provider windows", () => {
    const local7b = resolveModelContextWindow("ollama", "qwen2.5-coder:7b", "http://localhost:11434");
    expect(local7b.isLocalEstimate).toBe(true);
    expect(local7b.totalTokens).toBe(16_384);
    expect(local7b.usableTokens).toBeLessThan(local7b.totalTokens);

    const localSmall = resolveModelContextWindow("ollama", "llama3.2:3b", "http://localhost:11434");
    expect(localSmall.totalTokens).toBe(8_192);

    const gemini = resolveModelContextWindow("gemini", "gemini-2.5-pro");
    expect(gemini.isLocalEstimate).toBe(false);
    expect(gemini.totalTokens).toBe(1_000_000);
    expect(gemini.reserveBufferTokens).toBe(20_000);

    const claude = resolveModelContextWindow("anthropic", "claude-sonnet-4");
    expect(claude.totalTokens).toBe(200_000);

    const deepseek = resolveModelContextWindow("deepseek", "deepseek-chat");
    expect(deepseek.totalTokens).toBe(128_000);
  });

  it("formats token counts compactly", () => {
    expect(formatTokenCount(420)).toBe("420");
    expect(formatTokenCount(12_460)).toBe("12.5k");
    expect(formatTokenCount(1_000_000)).toBe("1.0M");
  });

  it("computes 4-category breakdown and transitions healthy -> warning -> critical zones", () => {
    const baseInput = {
      activeMode: "coder" as const,
      provider: "ollama",
      model: "llama3.2:3b", // 8,192 total -> 6,963 usable
      activeFileContent: "export const a = 1;\n".repeat(10),
    };

    const healthy = computeContextMetrics({ ...baseInput, messages: [] });
    expect(healthy.zone).toBe("healthy");
    expect(healthy.canCompact).toBe(false);
    expect(healthy.categories.systemTokens).toBeGreaterThan(0);
    expect(healthy.categories.workspaceTokens).toBeGreaterThan(0);

    // Fill to ~65-75% (warning)
    const warningMsgs: CompactableMessage[] = Array.from({ length: 6 }, (_, idx) => ({
      id: `w-${idx}`,
      role: idx % 2 === 0 ? "user" : "assistant",
      mode: "coder",
      createdAt: idx + 1,
      contextFiles: [],
      content: "x".repeat(2300),
    }));
    const warning = computeContextMetrics({ ...baseInput, messages: warningMsgs });
    expect(warning.zone).toBe("warning");
    expect(warning.canCompact).toBe(true);

    // Fill past 80% (critical)
    const criticalMsgs: CompactableMessage[] = Array.from({ length: 10 }, (_, idx) => ({
      id: `c-${idx}`,
      role: idx % 2 === 0 ? "user" : "assistant",
      mode: "coder",
      createdAt: idx + 1,
      contextFiles: [],
      content: "x".repeat(2400),
    }));
    const critical = computeContextMetrics({ ...baseInput, messages: criticalMsgs });
    expect(critical.zone).toBe("critical");
    expect(critical.percentUsed).toBeGreaterThanOrEqual(80);
  });

  it("cuts only at clean user-message boundaries", () => {
    const msgs: CompactableMessage[] = Array.from({ length: 10 }, (_, i) => ({
      id: `m-${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      mode: "coder",
      createdAt: i,
      contextFiles: [],
      content: `Message ${i} content`,
    }));

    const cut = findSafeCutIndex(msgs, 4, 3_200);
    expect(cut).toBe(6);
    expect(msgs[cut].role).toBe("user");
  });

  it("compacts long coding sessions with >70% savings while preserving files, errors, constraints & focus note", () => {
    const messages: CompactableMessage[] = [
      {
        id: "m1",
        role: "user",
        mode: "coder",
        createdAt: 1,
        contextFiles: ["src/store/pluginStore.ts"],
        content:
          "Fix uninstall in src/store/pluginStore.ts. You must never touch Cargo.lock and only edit TypeScript files.",
      },
      {
        id: "m2",
        role: "assistant",
        mode: "coder",
        createdAt: 2,
        contextFiles: ["src/store/pluginStore.ts"],
        content:
          "Encountered TS2345: Argument of type 'string | undefined' is not assignable.\n" +
          makeCodeBlock(55),
        toolSteps: [
          { stepId: "s1", label: "Read pluginStore.ts", status: "done", tool: "read_file" },
          { stepId: "s2", label: "Run vitest", status: "done", tool: "run_command" },
        ],
        proposedEdits: [
          {
            id: "e1",
            path: "src/store/pluginStore.ts",
            oldContent: "old",
            newContent: makeCodeBlock(30),
            status: "applied",
          },
        ],
      },
      {
        id: "m3",
        role: "user",
        mode: "coder",
        createdAt: 3,
        contextFiles: ["src/lib/uiLayoutGuards.ts"],
        content: "Also check src/lib/uiLayoutGuards.ts for horizontal resize slack.",
      },
      {
        id: "m4",
        role: "assistant",
        mode: "coder",
        createdAt: 4,
        contextFiles: ["src/lib/uiLayoutGuards.ts"],
        content: "Checked layout guards and updated min percentages.\n" + makeCodeBlock(45),
      },
      {
        id: "m5",
        role: "user",
        mode: "coder",
        createdAt: 5,
        contextFiles: [],
        content: "Great, now verify the tests.",
      },
      {
        id: "m6",
        role: "assistant",
        mode: "coder",
        createdAt: 6,
        contextFiles: [],
        content: "All 90 test files pass.",
      },
      {
        id: "m7",
        role: "user",
        mode: "coder",
        createdAt: 7,
        contextFiles: [],
        content: "Ready for the context meter.",
      },
      {
        id: "m8",
        role: "assistant",
        mode: "coder",
        createdAt: 8,
        contextFiles: [],
        content: "Proceeding with context meter implementation.",
      },
    ];

    const res = compactChatMessages(messages, {
      activeMode: "coder",
      keepRecentMessages: 4,
      focusNote: "Keep TS2345 fix and pluginStore uninstall behavior",
    });

    expect(res.didCompact).toBe(true);
    expect(res.stats).not.toBeNull();
    expect(res.stats!.savedPercent).toBeGreaterThan(70);
    expect(res.messages.length).toBe(5); // 1 checkpoint + 4 recent verbatim
    expect(res.messages[0].isCompactionCheckpoint).toBe(true);

    const checkpoint = res.messages[0].content;
    expect(checkpoint).toContain("<session_compaction_checkpoint");
    expect(checkpoint).toContain("src/store/pluginStore.ts");
    expect(checkpoint).toContain("src/lib/uiLayoutGuards.ts");
    expect(checkpoint).toContain("TS2345");
    expect(checkpoint).toContain("never touch Cargo.lock");
    expect(checkpoint).toContain("Keep TS2345 fix");
    expect(checkpoint).toContain("read_file×1");

    // Recent 4 messages preserved verbatim
    expect(res.messages.slice(1).map((m) => m.id)).toEqual(["m5", "m6", "m7", "m8"]);
  });

  it("isolates compaction strictly to the active mode and never alters other modes", () => {
    const messages: CompactableMessage[] = [
      {
        id: "mentor-1",
        role: "user",
        mode: "mentor",
        createdAt: 1,
        contextFiles: [],
        content: "Explain recursion in Python.",
      },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `coder-${i}`,
        role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        mode: "coder" as const,
        createdAt: i + 2,
        contextFiles: ["src/app.ts"],
        content: `Turn ${i}\n` + makeCodeBlock(25),
      })),
    ];

    const res = compactChatMessages(messages, {
      activeMode: "coder",
      keepRecentMessages: 2,
    });

    expect(res.didCompact).toBe(true);
    expect(res.messages.some((m) => m.id === "mentor-1")).toBe(true);
    expect(res.messages.filter((m) => m.mode === "coder").length).toBe(3); // 1 checkpoint + 2 kept
  });

  it("clamps barWidthPercent to 100% on context overflow while preserving exact token counts", () => {
    const hugeMsgs: CompactableMessage[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `ov-${idx}`,
      role: idx % 2 === 0 ? "user" : "assistant",
      mode: "coder",
      createdAt: idx + 1,
      contextFiles: [],
      content: "y".repeat(4000),
    }));
    const metrics = computeContextMetrics({
      activeMode: "coder",
      provider: "ollama",
      model: "llama3.2:3b",
      messages: hugeMsgs,
    });
    expect(metrics.zone).toBe("critical");
    expect(metrics.percentUsed).toBeGreaterThan(100);
    expect(metrics.barWidthPercent).toBe(100);
    expect(metrics.totalUsedTokens).toBeGreaterThan(metrics.usableWindowTokens);
  });

  it("supports multi-round re-compaction while preserving prior files and constraints", () => {
    const round1Input: CompactableMessage[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `r1-${idx}`,
      role: idx % 2 === 0 ? "user" : "assistant",
      mode: "coder",
      createdAt: idx + 1,
      contextFiles: idx === 0 ? ["src/core/engine.ts"] : [],
      content:
        idx === 0
          ? "Modify src/core/engine.ts and never modify Cargo.lock."
          : `Step ${idx}
` + makeCodeBlock(20),
    }));
    const r1 = compactChatMessages(round1Input, {
      activeMode: "coder",
      keepRecentMessages: 4,
    });
    expect(r1.didCompact).toBe(true);

    // Append 4 more turns and compact a second time
    const round2Input: CompactableMessage[] = [
      ...r1.messages,
      ...Array.from({ length: 4 }, (_, idx) => ({
        id: `r2-${idx}`,
        role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        mode: "coder" as const,
        createdAt: 100 + idx,
        contextFiles: idx === 0 ? ["src/ui/panel.tsx"] : [],
        content: `Round 2 step ${idx}
` + makeCodeBlock(20),
      })),
    ];
    const r2 = compactChatMessages(round2Input, {
      activeMode: "coder",
      keepRecentMessages: 4,
    });
    expect(r2.didCompact).toBe(true);
    expect(r2.messages.length).toBe(5);
    expect(r2.messages[0].isCompactionCheckpoint).toBe(true);
    expect(r2.messages[0].content).toContain("src/core/engine.ts");
    expect(r2.messages[0].content).toContain("never modify Cargo.lock");
  });

  it("overrides heuristic window with exact provider-reported context length (Ollama /api/ps & OpenRouter)", () => {
    // Ollama /api/ps reporting real VRAM-loaded 4096 overrides 16384 heuristic for qwen2.5-coder:7b
    const ollamaReal = resolveModelContextWindow("ollama", "qwen2.5-coder:7b", "http://localhost:11434", 4096);
    expect(ollamaReal.totalTokens).toBe(4096);
    expect(ollamaReal.isExactWindow).toBe(true);
    expect(ollamaReal.isLocalEstimate).toBe(false);
    expect(ollamaReal.usableTokens).toBe(4096 - Math.round(4096 * 0.15));

    // OpenRouter /models reporting 200k exact context_length
    const openRouterReal = resolveModelContextWindow("openrouter", "anthropic/claude-3.5-sonnet", "https://openrouter.ai/api/v1", 200_000);
    expect(openRouterReal.totalTokens).toBe(200_000);
    expect(openRouterReal.isExactWindow).toBe(true);
    expect(openRouterReal.usableTokens).toBe(180_000);

    // Invalid/tiny reported value (< 1024) safely falls back to heuristic
    const fallback = resolveModelContextWindow("ollama", "qwen2.5-coder:7b", "http://localhost:11434", 512);
    expect(fallback.isExactWindow).toBe(false);
    expect(fallback.totalTokens).toBe(16_384);
  });

  it("anchors totalUsedTokens to exact provider usage, scales 4 categories to sum exactly, and exposes cachedTokens", () => {
    const msgs: CompactableMessage[] = [
      { id: "u1", role: "user", mode: "coder", createdAt: 1, contextFiles: ["src/a.ts"], content: "Refactor auth flow" },
      { id: "a1", role: "assistant", mode: "coder", createdAt: 2, contextFiles: ["src/a.ts"], content: "Updated auth flow cleanly." },
    ];
    const metrics = computeContextMetrics({
      activeMode: "coder",
      provider: "openrouter",
      model: "anthropic/claude-3.5-sonnet",
      activeFileContent: "export function login() { return true; }\n".repeat(10),
      messages: msgs,
      reportedContextWindowTokens: 200_000,
      lastReportedUsage: {
        usage: { promptTokens: 42_000, completionTokens: 3_000, totalTokens: 45_000, cachedTokens: 18_500 },
        mode: "coder",
        customModeId: null,
        model: "anthropic/claude-3.5-sonnet",
        messageCountAtReport: 2,
      },
    });
    expect(metrics.isExactUsage).toBe(true);
    expect(metrics.isExactWindow).toBe(true);
    expect(metrics.totalUsedTokens).toBe(45_000);
    expect(metrics.cachedTokens).toBe(18_500);
    expect(metrics.percentUsed).toBe(25);
    const catSum =
      metrics.categories.systemTokens +
      metrics.categories.workspaceTokens +
      metrics.categories.conversationTokens +
      metrics.categories.toolAndEditTokens;
    expect(catSum).toBe(45_000);
  });

  it("adds incremental delta for new messages after report and ignores stale usage on mode/model mismatch", () => {
    const msgs: CompactableMessage[] = [
      { id: "u1", role: "user", mode: "coder", createdAt: 1, contextFiles: [], content: "Hello" },
      { id: "a1", role: "assistant", mode: "coder", createdAt: 2, contextFiles: [], content: "Hi!" },
      { id: "u2", role: "user", mode: "coder", createdAt: 3, contextFiles: [], content: "Explain this long function " + "abc ".repeat(80) },
    ];
    const withDelta = computeContextMetrics({
      activeMode: "coder",
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      messages: msgs,
      reportedContextWindowTokens: 4096,
      lastReportedUsage: {
        usage: { promptTokens: 1800, completionTokens: 200, totalTokens: 2000, cachedTokens: null },
        mode: "coder",
        customModeId: null,
        model: "qwen2.5-coder:7b",
        messageCountAtReport: 2,
      },
    });
    expect(withDelta.isExactUsage).toBe(true);
    expect(withDelta.totalUsedTokens).toBeGreaterThan(2000);
    expect(withDelta.cachedTokens).toBeNull();

    // Model mismatch reverts cleanly to heuristic estimate
    const modelMismatch = computeContextMetrics({
      activeMode: "coder",
      provider: "ollama",
      model: "llama3.2:3b",
      messages: msgs,
      lastReportedUsage: {
        usage: { promptTokens: 1800, completionTokens: 200, totalTokens: 2000 },
        mode: "coder",
        customModeId: null,
        model: "qwen2.5-coder:7b",
        messageCountAtReport: 2,
      },
    });
    expect(modelMismatch.isExactUsage).toBe(false);

    // Mode mismatch reverts cleanly to heuristic estimate
    const modeMismatch = computeContextMetrics({
      activeMode: "mentor",
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      messages: msgs,
      lastReportedUsage: {
        usage: { promptTokens: 1800, completionTokens: 200, totalTokens: 2000 },
        mode: "coder",
        customModeId: null,
        model: "qwen2.5-coder:7b",
        messageCountAtReport: 2,
      },
    });
    expect(modeMismatch.isExactUsage).toBe(false);
  });
});
