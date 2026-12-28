import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeResponsivePanelBounds,
  isClippedHorizontally,
  rectsOverlap,
} from "./uiLayoutGuards";

const SRC_ROOT = path.resolve(__dirname, "..");
const readSrc = (rel: string) =>
  fs.readFileSync(path.join(SRC_ROOT, rel), "utf-8");

describe("UI Responsiveness & Layout Guards", () => {
  it("keeps 3-pane panel minimums valid (sum <= 100%) across all desktop & compact viewports", () => {
    const widths = [640, 800, 900, 960, 1024, 1280, 1440, 1920, 2560, 3840];
    for (const vw of widths) {
      const bounds = computeResponsivePanelBounds(vw);
      expect(bounds.leftMinPct + bounds.centerMinPct + bounds.rightMinPct).toBeLessThanOrEqual(100);
      expect(bounds.leftMinPct).toBeGreaterThanOrEqual(15);
      expect(bounds.rightMinPct).toBeGreaterThanOrEqual(20);
      expect(bounds.centerMinPct).toBeGreaterThanOrEqual(28);
      expect(bounds.leftDefaultPct).toBeGreaterThanOrEqual(bounds.leftMinPct);
      expect(bounds.rightDefaultPct).toBeGreaterThanOrEqual(bounds.rightMinPct);
    }
  });

  it("preserves horizontal resize slack so left and right sidebars can be widened", () => {
    for (const vw of [1280, 1440, 1920, 2560, 3840]) {
      const bounds = computeResponsivePanelBounds(vw);
      const totalMin = bounds.leftMinPct + bounds.centerMinPct + bounds.rightMinPct;
      expect(totalMin).toBeLessThanOrEqual(75);
      expect(bounds.centerMinPct).toBe(28);
    }
    const compact = computeResponsivePanelBounds(900);
    expect(compact.leftMinPct + compact.centerMinPct + compact.rightMinPct).toBeLessThan(100);
  });

  it("allocates readable pixel minimums on 900x600 minimum window size", () => {
    const bounds = computeResponsivePanelBounds(900);
    const avail = 900 - 44; // ActivityBar is 44px
    const leftMinPx = (bounds.leftMinPct / 100) * avail;
    const rightMinPx = (bounds.rightMinPct / 100) * avail;
    expect(leftMinPx).toBeGreaterThanOrEqual(175);
    expect(rightMinPx).toBeGreaterThanOrEqual(245);
  });

  it("accurately detects overlapping vs adjacent/disjoint UI rectangles", () => {
    const btnA = { left: 10, top: 6, right: 90, bottom: 34, width: 80, height: 28 };
    const btnAdjacent = { left: 90, top: 6, right: 170, bottom: 34, width: 80, height: 28 };
    const btnOverlap = { left: 82, top: 6, right: 162, bottom: 34, width: 80, height: 28 };
    const btnBelow = { left: 10, top: 36, right: 90, bottom: 64, width: 80, height: 28 };

    expect(rectsOverlap(btnA, btnAdjacent)).toBe(false);
    expect(rectsOverlap(btnA, btnBelow)).toBe(false);
    expect(rectsOverlap(btnA, btnOverlap)).toBe(true);
  });

  it("accurately detects horizontally clipped buttons", () => {
    const inside = { left: 820, top: 6, right: 896, bottom: 34, width: 76, height: 28 };
    const clippedRight = { left: 840, top: 6, right: 912, bottom: 34, width: 72, height: 28 };
    const clippedLeft = { left: -12, top: 6, right: 40, bottom: 34, width: 52, height: 28 };

    expect(isClippedHorizontally(inside, 900)).toBe(false);
    expect(isClippedHorizontally(clippedRight, 900)).toBe(true);
    expect(isClippedHorizontally(clippedLeft, 900)).toBe(true);
  });

  it("defines all required CSS @container responsive rules in index.css", () => {
    const css = readSrc("index.css");
    expect(css).toContain("@container buz-header (max-width: 1160px)");
    expect(css).toContain("@container buz-header (max-width: 1020px)");
    expect(css).toContain("@container buz-header (max-width: 880px)");
    expect(css).toContain("@container buz-header (max-width: 700px)");
    expect(css).toContain("@container buz-ext-details (min-width: 680px)");
    expect(css).toContain("@container buz-debug-toolbar (max-width: 540px)");
    expect(css).toContain("@container buz-debug-toolbar (max-width: 440px)");
    expect(css).toContain("@container buz-explorer (max-width: 215px)");
    expect(css).toContain("@container buz-statusbar (max-width: 470px)");
    expect(css).toContain("@container buz-term (max-width: 330px)");
    expect(css).toContain("@container buz-preview (max-width: 280px)");
    expect(css).toContain("@container buz-diff-header (max-width: 460px)");
    expect(css).toContain("@container buz-chat-footer (max-width: 370px)");
  });

  it("enforces zero-wrap brand and responsive header labels in HeaderToolbar.tsx", () => {
    const header = readSrc("components/layout/HeaderToolbar.tsx");
    expect(header).toContain("buz-header-container");
    expect(header).toContain("whitespace-nowrap");
    expect(header).toContain("buz-header-label-md");
    expect(header).toContain("buz-header-label-lg");
    expect(header).toContain("buz-header-label-xl");
  });

  it("enforces min-h-0 scroll safety in AtomicTodoPanel and 2-row responsive footer in AgentChatPanel", () => {
    const todo = readSrc("components/todo/AtomicTodoPanel.tsx");
    expect(todo).toContain("min-h-0 flex-1");

    const chat = readSrc("components/chat/AgentChatPanel.tsx");
    expect(chat).toContain("flex-nowrap items-center gap-1 overflow-x-auto");
    expect(chat).toContain("buz-chat-footer");
    expect(chat).toContain("buz-chat-footer-inner");
    expect(chat).toContain("buz-chat-model-slot");
    expect(chat).toContain("buz-chat-actions-row");
  });

  it("enforces sleek hairline resize handles without protruding GripVertical boxes", () => {
    const resizable = readSrc("components/ui/resizable.tsx");
    expect(resizable).not.toContain("GripVertical");
  });
});
