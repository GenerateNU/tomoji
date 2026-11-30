"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Calls `loadMore` once the returned element scrolls into view, after a short
 * pause. Convex pages arrive almost instantly, so without the pause new items
 * would appear before the creator sees anything loading; `pending` is true
 * during it so the caller can show its loading state.
 *
 * The observer is rebuilt whenever `canLoad` changes, and a new observer
 * reports its target immediately, so a short page that still shows the
 * sentinel after a load keeps loading until it fills the screen.
 */
export function useLoadOnScroll<T extends Element>(
  canLoad: boolean,
  loadMore: () => void,
  delayMs = 600,
) {
  const ref = useRef<T>(null);
  const load = useRef(loadMore);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    load.current = loadMore;
  });

  useEffect(() => {
    const target = ref.current;
    if (!canLoad || !target) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver((entries) => {
      if (timer !== undefined || !entries.some((entry) => entry.isIntersecting)) return;
      setPending(true);
      timer = setTimeout(() => {
        timer = undefined;
        setPending(false);
        load.current();
      }, delayMs);
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      setPending(false);
    };
  }, [canLoad, delayMs]);

  return { ref, pending };
}
