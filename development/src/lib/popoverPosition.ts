export interface ViewportPopoverStyle {
  position: "fixed";
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export interface ComputePopoverPositionInput {
  anchorRect: Pick<
    DOMRect,
    "top" | "bottom" | "left" | "right" | "width" | "height"
  >;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  preferredSide: "up" | "down";
  preferredAlign?: "start" | "end";
  gap?: number;
  margin?: number;
  maxHeightCap?: number;
}

/**
 * Computes viewport-clamped `position: fixed` coordinates for portaled popovers
 * so dropdowns inside narrow or `overflow-hidden` IDE panels are never clipped.
 */
export function computePopoverPosition({
  anchorRect,
  viewportWidth,
  viewportHeight,
  popoverWidth,
  preferredSide,
  preferredAlign = "end",
  gap = 6,
  margin = 8,
  maxHeightCap = 340,
}: ComputePopoverPositionInput): ViewportPopoverStyle {
  const safeVw = Math.max(320, viewportWidth || 0);
  const safeVh = Math.max(240, viewportHeight || 0);

  if (anchorRect.width === 0 && anchorRect.height === 0) {
    const fallbackMax = Math.min(maxHeightCap, Math.max(120, safeVh - margin * 2));
    return preferredSide === "up"
      ? { position: "fixed", right: margin, bottom: margin, maxHeight: fallbackMax }
      : { position: "fixed", right: margin, top: margin, maxHeight: fallbackMax };
  }

  const effectiveWidth = Math.min(popoverWidth, Math.max(160, safeVw - margin * 2));
  const idealLeft =
    preferredAlign === "start" ? anchorRect.left : anchorRect.right - effectiveWidth;
  const left = Math.round(
    Math.max(margin, Math.min(idealLeft, safeVw - effectiveWidth - margin))
  );

  const spaceAbove = anchorRect.top - gap - margin;
  const spaceBelow = safeVh - anchorRect.bottom - gap - margin;

  let side = preferredSide;
  if (preferredSide === "up" && spaceAbove < 140 && spaceBelow > spaceAbove) {
    side = "down";
  } else if (preferredSide === "down" && spaceBelow < 140 && spaceAbove > spaceBelow) {
    side = "up";
  }

  if (side === "up") {
    const bottom = Math.round(Math.max(margin, safeVh - anchorRect.top + gap));
    const maxHeight = Math.round(Math.min(maxHeightCap, Math.max(120, spaceAbove)));
    return { position: "fixed", left, bottom, maxHeight };
  }

  const top = Math.round(Math.max(margin, anchorRect.bottom + gap));
  const maxHeight = Math.round(Math.min(maxHeightCap, Math.max(120, spaceBelow)));
  return { position: "fixed", left, top, maxHeight };
}
