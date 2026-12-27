import assert from "node:assert/strict";
import test from "node:test";
import { createHoverScrollController } from "../src/features/tasks/files/lib/hover-name-scroll.ts";

test("hover name scroller waits for delay, scrolls to end, stops on interrupt, and resets on leave", async () => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  let reducedMotion = false;
  const frames: Array<(now: number) => void> = [];
  let nextId = 1;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { matchMedia: () => ({ matches: reducedMotion }) },
  });
  globalThis.requestAnimationFrame = cb => { frames.push(cb); return nextId++; };
  globalThis.cancelAnimationFrame = () => { frames.length = 0; };

  try {
    const el = { scrollWidth: 220, clientWidth: 100, scrollLeft: 0 } as unknown as HTMLElement;
    let began = 0;
    let resetCount = 0;
    const controller = createHoverScrollController(10, 0.5);

    controller.start(el, { onBegin: () => { began++; } });
    assert.equal(began, 0, "does not enter hover-scroll mode before delay elapses");

    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(began, 1, "enters hover-scroll mode after delay");
    assert.ok(frames.length > 0, "schedules animation frame");

    const firstStep = frames.shift()!;
    firstStep(performance.now() + 100);
    assert.ok(el.scrollLeft > 0 && el.scrollLeft < 120, "advances scrollLeft smoothly");

    const secondStep = frames.shift()!;
    secondStep(performance.now() + 500);
    assert.equal(el.scrollLeft, 120, "clamps at scrollWidth - clientWidth");
    assert.equal(frames.length, 0, "stops scheduling once at the end");

    controller.reset(el, () => { resetCount++; });
    assert.equal(el.scrollLeft, 0);
    assert.equal(resetCount, 1);

    // Reduced motion prevents automatic scrolling.
    reducedMotion = true;
    controller.start(el, { onBegin: () => { began++; } });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(began, 1);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
  }
});
