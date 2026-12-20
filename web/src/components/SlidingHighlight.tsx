import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import {
  computeSlidingPillRect,
  shouldAnimateGlassMotion,
  type SlidingPillRect,
} from '../services/motionHelpers';

interface UseSlidingHighlightOptions {
  insetX?: number;
}

export interface SlidingHighlightController {
  activeRect: SlidingPillRect | null;
  visible: boolean;
  pillStyle: CSSProperties;
  bindItem: {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
  };
  clearHighlight: () => void;
  hoveredKey: string | null;
  bindKeyedItem: (key: string) => {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
  };
}

function getPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Lightweight zero-dependency GPU-composited spring sliding highlight hook.
 * Measures hovered/focused items relative to `containerRef` (including scrollTop/scrollLeft)
 * and keeps the last translate3d coordinate on leave so opacity fades cleanly without snapping.
 */
export function useSlidingHighlight(
  containerRef: RefObject<HTMLElement | null>,
  options: UseSlidingHighlightOptions = {}
): SlidingHighlightController {
  const insetX = options.insetX ?? 0;
  const [activeRect, setActiveRect] = useState<SlidingPillRect | null>(null);
  const [visible, setVisible] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const reducedMotionRef = useRef(false);

  useEffect(() => {
    reducedMotionRef.current = getPrefersReducedMotion();
  }, []);

  const measureElement = useCallback(
    (el: HTMLElement | null) => {
      const container = containerRef.current;
      if (!container || !el) return;
      const cRect = container.getBoundingClientRect();
      const iRect = el.getBoundingClientRect();
      if (iRect.width === 0 || iRect.height === 0) return;
      const next = computeSlidingPillRect(
        cRect,
        iRect,
        container.scrollTop,
        container.scrollLeft,
        insetX
      );
      setActiveRect(next);
      setVisible(true);
    },
    [containerRef, insetX]
  );

  // Keep pill aligned cleanly if container scrolls while hovered
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onScroll = () => {
      if (visible && activeElRef.current) {
        measureElement(activeElRef.current);
      }
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [containerRef, measureElement, visible]);

  const clearHighlight = useCallback(() => {
    activeElRef.current = null;
    setHoveredKey(null);
    setVisible(false);
  }, []);

  const onEnterOrFocus = useCallback(
    (el: HTMLElement, key?: string) => {
      activeElRef.current = el;
      if (key !== undefined) setHoveredKey(key);
      measureElement(el);
    },
    [measureElement]
  );

  const bindItem = {
    onMouseEnter: (e: MouseEvent<HTMLElement>) => onEnterOrFocus(e.currentTarget),
    onFocus: (e: FocusEvent<HTMLElement>) => onEnterOrFocus(e.currentTarget),
  };

  const bindKeyedItem = useCallback(
    (key: string) => ({
      onMouseEnter: (e: MouseEvent<HTMLElement>) => onEnterOrFocus(e.currentTarget, key),
      onFocus: (e: FocusEvent<HTMLElement>) => onEnterOrFocus(e.currentTarget, key),
    }),
    [onEnterOrFocus]
  );

  const animate = shouldAnimateGlassMotion(reducedMotionRef.current);
  const pillStyle: CSSProperties = {
    transform: activeRect
      ? `translate3d(${activeRect.left}px, ${activeRect.top}px, 0)`
      : 'translate3d(0px, 0px, 0)',
    width: activeRect ? `${activeRect.width}px` : '0px',
    height: activeRect ? `${activeRect.height}px` : '0px',
    opacity: visible && activeRect ? 1 : 0,
    transition: animate
      ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1), height 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease'
      : 'none',
    willChange: 'transform, width, height, opacity',
  };

  return {
    activeRect,
    visible,
    pillStyle,
    bindItem,
    clearHighlight,
    hoveredKey,
    bindKeyedItem,
  };
}

interface SlidingHighlightProps {
  style: CSSProperties;
  variant?: 'menu' | 'sidebar';
  className?: string;
}

/**
 * Pure GPU-composited Liquid Glass floating highlight pill.
 * Strictly `pointer-events-none select-none aria-hidden="true"` at `z-0` so it can NEVER intercept clicks.
 */
export function SlidingHighlight({
  style,
  variant = 'menu',
  className = '',
}: SlidingHighlightProps) {
  const variantClass =
    variant === 'sidebar' ? 'liquid-glass-pill-sidebar' : 'liquid-glass-pill';
  return (
    <div
      aria-hidden="true"
      style={style}
      className={`pointer-events-none absolute top-0 left-0 z-0 select-none ${variantClass} ${className}`}
    />
  );
}
