import { describe, expect, it } from "vitest";
import { computePopoverPosition } from "./popoverPosition";

describe("computePopoverPosition", () => {
  it("returns safe fallback coordinates when anchor has zero layout rect (jsdom)", () => {
    const up = computePopoverPosition({
      anchorRect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 288,
      preferredSide: "up",
    });
    expect(up).toEqual({ position: "fixed", right: 8, bottom: 8, maxHeight: 340 });

    const down = computePopoverPosition({
      anchorRect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 },
      viewportWidth: 0,
      viewportHeight: 0,
      popoverWidth: 288,
      preferredSide: "down",
    });
    expect(down.position).toBe("fixed");
    expect(down.top).toBe(8);
    expect(down.right).toBe(8);
    expect(down.maxHeight).toBeGreaterThanOrEqual(120);
  });

  it("clamps horizontal position inside viewport when anchor is near left or right edge", () => {
    const nearRight = computePopoverPosition({
      anchorRect: { top: 540, bottom: 564, left: 760, right: 890, width: 130, height: 24 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 288,
      preferredSide: "up",
      preferredAlign: "start",
    });
    expect(nearRight.left).toBe(900 - 288 - 8);
    expect(nearRight.bottom).toBe(66);

    const nearLeft = computePopoverPosition({
      anchorRect: { top: 540, bottom: 564, left: 4, right: 90, width: 86, height: 24 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 288,
      preferredSide: "up",
      preferredAlign: "end",
    });
    expect(nearLeft.left).toBe(8);
  });

  it("flips side when preferred side has insufficient vertical space", () => {
    const flippedDown = computePopoverPosition({
      anchorRect: { top: 60, bottom: 84, left: 500, right: 620, width: 120, height: 24 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 240,
      preferredSide: "up",
    });
    expect(flippedDown.top).toBe(90);
    expect(flippedDown.bottom).toBeUndefined();

    const flippedUp = computePopoverPosition({
      anchorRect: { top: 520, bottom: 544, left: 500, right: 620, width: 120, height: 24 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 240,
      preferredSide: "down",
    });
    expect(flippedUp.bottom).toBe(86);
    expect(flippedUp.top).toBeUndefined();
  });

  it("keeps preferred down placement when there is enough space below", () => {
    const down = computePopoverPosition({
      anchorRect: { top: 100, bottom: 132, left: 300, right: 500, width: 200, height: 32 },
      viewportWidth: 900,
      viewportHeight: 600,
      popoverWidth: 240,
      preferredSide: "down",
      preferredAlign: "end",
      maxHeightCap: 300,
    });
    expect(down.top).toBe(138);
    expect(down.left).toBe(260);
    expect(down.maxHeight).toBe(300);
  });
});
