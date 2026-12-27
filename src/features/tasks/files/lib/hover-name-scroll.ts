/**
 * Shared 300ms-delayed hover horizontal scroll for truncated file and folder names.
 * Respects reduced motion, stops immediately on manual wheel/pointer input, and resets on leave.
 */
export const HOVER_NAME_SCROLL_DELAY_MS = 300;
export const HOVER_NAME_SCROLL_SPEED_PX_PER_MS = 0.04;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export type HoverScrollController = {
  start: (element: HTMLElement | null, options?: { onBegin?: () => void }) => void;
  stop: () => void;
  reset: (element: HTMLElement | null, onReset?: () => void) => void;
};

export function createHoverScrollController(
  delayMs = HOVER_NAME_SCROLL_DELAY_MS,
  speedPxPerMs = HOVER_NAME_SCROLL_SPEED_PX_PER_MS,
): HoverScrollController {
  let delayTimer: ReturnType<typeof setTimeout> | null = null;
  let frameId: number | null = null;

  function stop() {
    if (delayTimer !== null) {
      clearTimeout(delayTimer);
      delayTimer = null;
    }
    if (frameId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameId);
    }
    frameId = null;
  }

  function start(element: HTMLElement | null, options?: { onBegin?: () => void }) {
    if (!element || prefersReducedMotion()) return;
    stop();
    const begin = () => {
      delayTimer = null;
      options?.onBegin?.();
      const end = element.scrollWidth - element.clientWidth;
      if (end <= 1) return;
      const from = element.scrollLeft;
      const startTime = performance.now();
      const step = (now: number) => {
        const next = from + Math.max(0, now - startTime) * speedPxPerMs;
        element.scrollLeft = Math.min(end, next);
        frameId = next < end ? requestAnimationFrame(step) : null;
      };
      frameId = requestAnimationFrame(step);
    };
    if (delayMs > 0) {
      delayTimer = setTimeout(begin, delayMs);
    } else {
      begin();
    }
  }

  function reset(element: HTMLElement | null, onReset?: () => void) {
    stop();
    if (element) element.scrollLeft = 0;
    onReset?.();
  }

  return { start, stop, reset };
}
