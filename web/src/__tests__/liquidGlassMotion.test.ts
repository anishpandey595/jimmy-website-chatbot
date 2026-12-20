import { describe, expect, it } from 'vitest';
import {
  computeSlidingPillRect,
  resolveIndicatorDotState,
  shouldAnimateGlassMotion,
  type BoxRect,
} from '../services/motionHelpers';

const BASE_CONTAINER: BoxRect = {
  top: 100,
  left: 20,
  width: 300,
  height: 400,
};

describe('computeSlidingPillRect', () => {
  it('computes exact position relative to container with zero scroll', () => {
    const item: BoxRect = { top: 140, left: 28, width: 284, height: 36 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item)).toEqual({
      top: 40,
      left: 8,
      width: 284,
      height: 36,
    });
  });

  it('accounts for vertical scrollTop in scrollable dropdowns and sidebars', () => {
    const item: BoxRect = { top: 180, left: 28, width: 284, height: 42 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 240, 0)).toEqual({
      top: 320,
      left: 8,
      width: 284,
      height: 42,
    });
  });

  it('accounts for horizontal scrollLeft', () => {
    const item: BoxRect = { top: 112, left: 45, width: 260, height: 32 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 0, 50)).toEqual({
      top: 12,
      left: 75,
      width: 260,
      height: 32,
    });
  });

  it('accounts for combined vertical and horizontal scroll offsets', () => {
    const item: BoxRect = { top: 164, left: 32, width: 270, height: 38 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 120, 15)).toEqual({
      top: 184,
      left: 27,
      width: 270,
      height: 38,
    });
  });

  it.each([
    [0, 8, 284],
    [4, 12, 276],
    [8, 16, 268],
    [12, 20, 260],
  ])('applies insetX=%i cleanly (left=%i, width=%i)', (insetX, expectedLeft, expectedWidth) => {
    const item: BoxRect = { top: 120, left: 28, width: 284, height: 36 };
    const rect = computeSlidingPillRect(BASE_CONTAINER, item, 0, 0, insetX);
    expect(rect.left).toBe(expectedLeft);
    expect(rect.width).toBe(expectedWidth);
    expect(rect.top).toBe(20);
    expect(rect.height).toBe(36);
  });

  it('ignores negative insetX values safely', () => {
    const item: BoxRect = { top: 120, left: 28, width: 284, height: 36 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 0, 0, -10)).toEqual({
      top: 20,
      left: 8,
      width: 284,
      height: 36,
    });
  });

  it('clamps width to 0 when insetX exceeds half item width', () => {
    const item: BoxRect = { top: 120, left: 28, width: 20, height: 36 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 0, 0, 15)).toEqual({
      top: 20,
      left: 23,
      width: 0,
      height: 36,
    });
  });

  it('clamps negative raw coordinates to 0', () => {
    const itemAbove: BoxRect = { top: 60, left: 5, width: 200, height: 30 };
    expect(computeSlidingPillRect(BASE_CONTAINER, itemAbove, 0, 0)).toEqual({
      top: 0,
      left: 0,
      width: 200,
      height: 30,
    });
  });

  it('handles non-finite scroll and inset values safely', () => {
    const item: BoxRect = { top: 150, left: 30, width: 280, height: 40 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, Number.NaN, Number.POSITIVE_INFINITY, Number.NaN)).toEqual({
      top: 50,
      left: 10,
      width: 280,
      height: 40,
    });
  });

  it('rounds fractional sub-pixel values to 2 decimal places', () => {
    const container: BoxRect = { top: 100.333, left: 20.111, width: 300, height: 400 };
    const item: BoxRect = { top: 145.678, left: 28.555, width: 283.337, height: 36.789 };
    expect(computeSlidingPillRect(container, item, 10.125, 0)).toEqual({
      top: 55.47,
      left: 8.44,
      width: 283.34,
      height: 36.79,
    });
  });

  it('handles zero-dimension item gracefully', () => {
    const zero: BoxRect = { top: 100, left: 20, width: 0, height: 0 };
    expect(computeSlidingPillRect(BASE_CONTAINER, zero)).toEqual({
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    });
  });

  it('handles negative item dimensions by clamping to 0', () => {
    const neg: BoxRect = { top: 120, left: 28, width: -12, height: -5 };
    expect(computeSlidingPillRect(BASE_CONTAINER, neg)).toEqual({
      top: 20,
      left: 8,
      width: 0,
      height: 0,
    });
  });

  it('produces monotonically increasing top coordinates on top-to-bottom glide', () => {
    const rows: BoxRect[] = Array.from({ length: 5 }, (_, idx) => ({
      top: 108 + idx * 44,
      left: 28,
      width: 284,
      height: 40,
    }));
    const rects = rows.map((row) => computeSlidingPillRect(BASE_CONTAINER, row, 0, 0));
    expect(rects.map((r) => r.top)).toEqual([8, 52, 96, 140, 184]);
    for (let i = 1; i < rects.length; i++) {
      expect(rects[i].top).toBeGreaterThan(rects[i - 1].top);
      expect(rects[i].height).toBe(40);
    }
  });

  it('produces monotonically decreasing top coordinates on bottom-to-top glide', () => {
    const rows: BoxRect[] = [4, 3, 2, 1, 0].map((idx) => ({
      top: 108 + idx * 44,
      left: 28,
      width: 284,
      height: 40,
    }));
    const rects = rows.map((row) => computeSlidingPillRect(BASE_CONTAINER, row, 100, 0));
    expect(rects.map((r) => r.top)).toEqual([284, 240, 196, 152, 108]);
    for (let i = 1; i < rects.length; i++) {
      expect(rects[i].top).toBeLessThan(rects[i - 1].top);
    }
  });

  it('preserves exact alignment when gliding across a scrolled group header gap', () => {
    const todayRow: BoxRect = { top: 140, left: 28, width: 252, height: 32 };
    const yesterdayRow: BoxRect = { top: 204, left: 28, width: 252, height: 32 };
    const scrollTop = 320;
    const r1 = computeSlidingPillRect(BASE_CONTAINER, todayRow, scrollTop);
    const r2 = computeSlidingPillRect(BASE_CONTAINER, yesterdayRow, scrollTop);
    expect(r2.top - r1.top).toBe(64);
    expect(r1.left).toBe(r2.left);
    expect(r1.width).toBe(r2.width);
  });

  it('handles scrolled-above-viewport item that becomes positive after scrollTop', () => {
    const item: BoxRect = { top: 20, left: 28, width: 250, height: 34 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, 180, 0)).toEqual({
      top: 100,
      left: 8,
      width: 250,
      height: 34,
    });
  });

  it('handles negative scrollTop (elastic bounce) without breaking non-negative clamp', () => {
    const item: BoxRect = { top: 110, left: 28, width: 250, height: 34 };
    expect(computeSlidingPillRect(BASE_CONTAINER, item, -25, 0)).toEqual({
      top: 0,
      left: 8,
      width: 250,
      height: 34,
    });
  });

  it('adapts height accurately when gliding between single-line and badge rows', () => {
    const singleLine: BoxRect = { top: 120, left: 28, width: 284, height: 36 };
    const multiLineModel: BoxRect = { top: 160, left: 28, width: 284, height: 58 };
    expect(computeSlidingPillRect(BASE_CONTAINER, singleLine).height).toBe(36);
    expect(computeSlidingPillRect(BASE_CONTAINER, multiLineModel).height).toBe(58);
  });
});

describe('resolveIndicatorDotState', () => {
  it.each([
    [true, false, 'active'],
    [true, true, 'active'],
    [false, true, 'hover'],
    [false, false, 'hidden'],
  ] as const)(
    'returns %s for isActive=%s and isHovered=%s',
    (isActive, isHovered, expected) => {
      expect(resolveIndicatorDotState({ isActive, isHovered })).toBe(expected);
    }
  );
});

describe('shouldAnimateGlassMotion', () => {
  it.each([
    [true, false],
    [false, true],
  ])('returns %s when prefersReducedMotion=%s', (prefersReducedMotion, expected) => {
    expect(shouldAnimateGlassMotion(prefersReducedMotion)).toBe(expected);
  });
});
