"use client";

import { useCallback } from "react";

/** True when `target`, or an ancestor up to `root`, can still scroll vertically by `deltaY`. */
function canScroll(target: EventTarget | null, root: HTMLElement, deltaY: number): boolean {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight) {
      const { overflowY } = getComputedStyle(node);
      if (overflowY === "auto" || overflowY === "scroll") {
        const atTop = node.scrollTop <= 0;
        const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
        if (deltaY < 0 ? !atTop : !atBottom) return true;
      }
    }
    if (node === root) break;
  }
  return false;
}

/**
 * A callback ref that keeps wheel and touch scrolling inside a floating panel
 * from scrolling the page behind it. Scrollable regions inside still scroll.
 * CSS `overscroll-behavior` can't do this alone: it only takes effect on an
 * element that actually overflows, and short panels don't.
 */
export function useContainScroll<T extends HTMLElement>() {
  return useCallback((root: T | null) => {
    if (!root) return;
    let touchY = 0;

    function onWheel(event: WheelEvent) {
      if (event.ctrlKey) return; // pinch-zoom
      if (!canScroll(event.target, root!, event.deltaY)) event.preventDefault();
    }
    function onTouchStart(event: TouchEvent) {
      touchY = event.touches[0]?.clientY ?? 0;
    }
    function onTouchMove(event: TouchEvent) {
      if (event.touches.length !== 1) return;
      const y = event.touches[0].clientY;
      const deltaY = touchY - y;
      touchY = y;
      if (!canScroll(event.target, root!, deltaY)) event.preventDefault();
    }

    // Non-passive, or preventDefault is ignored.
    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("touchstart", onTouchStart, { passive: true });
    root.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      root.removeEventListener("wheel", onWheel);
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchmove", onTouchMove);
    };
  }, []);
}
