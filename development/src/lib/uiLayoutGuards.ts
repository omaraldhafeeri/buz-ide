export interface PanelBounds {
  leftMinPct: number;
  rightMinPct: number;
  centerMinPct: number;
  leftDefaultPct: number;
  rightDefaultPct: number;
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Computes responsive percentage bounds for the 3-pane WorkspaceLayout
 * so neither sidebar collapses into an unusable sliver on 900x600 windows
 * while guaranteeing leftMinPct + centerMinPct + rightMinPct <= 100.
 */
export function computeResponsivePanelBounds(viewportWidth: number): PanelBounds {
  const availWidth = Math.max(640, viewportWidth - 44); // 44px ActivityBar
  const leftMinPct = Math.min(26, Math.max(15, Math.ceil((180 / availWidth) * 100)));
  const rightMinPct = Math.min(34, Math.max(20, Math.ceil((250 / availWidth) * 100)));
  const centerMinPct = 28;

  // Guarantee total minimum percentages never exceed 100%
  const safeLeftMin =
    leftMinPct + rightMinPct + centerMinPct > 100
      ? Math.max(15, 100 - rightMinPct - centerMinPct)
      : leftMinPct;

  return {
    leftMinPct: safeLeftMin,
    rightMinPct,
    centerMinPct,
    leftDefaultPct: Math.max(19, safeLeftMin),
    rightDefaultPct: Math.max(26, rightMinPct),
  };
}

/**
 * Returns true if two visible DOM rectangles overlap by more than `tolerancePx`.
 */
export function rectsOverlap(a: RectLike, b: RectLike, tolerancePx = 1): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) {
    return false;
  }
  return (
    a.right > b.left + tolerancePx &&
    b.right > a.left + tolerancePx &&
    a.bottom > b.top + tolerancePx &&
    b.bottom > a.top + tolerancePx
  );
}

/**
 * Returns true if a visible element extends outside the viewport horizontally.
 */
export function isClippedHorizontally(
  rect: RectLike,
  viewportWidth: number,
  tolerancePx = 1
): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return rect.left < -tolerancePx || rect.right > viewportWidth + tolerancePx;
}
