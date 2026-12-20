/**
 * Pure geometry and motion helpers for GPU-composited Liquid Glass sliding hover pills
 * and Sidebar chat indicator dots. Zero DOM dependency so all math is deterministically testable.
 */

export interface BoxRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SlidingPillRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type IndicatorDotState = 'active' | 'hover' | 'hidden';

/**
 * Computes the pixel-accurate `{ top, left, width, height }` for a sliding highlight pill
 * relative to its positioned container, accounting for container scroll offsets.
 */
export function computeSlidingPillRect(
  containerRect: BoxRect,
  itemRect: BoxRect,
  scrollTop = 0,
  scrollLeft = 0,
  insetX = 0
): SlidingPillRect {
  const safeScrollTop = Number.isFinite(scrollTop) ? scrollTop : 0;
  const safeScrollLeft = Number.isFinite(scrollLeft) ? scrollLeft : 0;
  const safeInsetX = Number.isFinite(insetX) && insetX > 0 ? insetX : 0;

  const rawTop = itemRect.top - containerRect.top + safeScrollTop;
  const rawLeft = itemRect.left - containerRect.left + safeScrollLeft + safeInsetX;
  const rawWidth = itemRect.width - safeInsetX * 2;
  const rawHeight = itemRect.height;

  return {
    top: Math.max(0, Math.round(rawTop * 100) / 100),
    left: Math.max(0, Math.round(rawLeft * 100) / 100),
    width: Math.max(0, Math.round(rawWidth * 100) / 100),
    height: Math.max(0, Math.round(rawHeight * 100) / 100),
  };
}

/**
 * Resolves the circular indicator dot state for a sidebar chat row.
 */
export function resolveIndicatorDotState(input: {
  isActive: boolean;
  isHovered: boolean;
}): IndicatorDotState {
  if (input.isActive) return 'active';
  if (input.isHovered) return 'hover';
  return 'hidden';
}

/**
 * Respects `prefers-reduced-motion: reduce` cleanly.
 */
export function shouldAnimateGlassMotion(prefersReducedMotion: boolean): boolean {
  return !Boolean(prefersReducedMotion);
}
