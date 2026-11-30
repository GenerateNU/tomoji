"use client";

import { useEffect, useRef } from "react";

/**
 * Calls `loadMore` when the returned element scrolls within `margin` of the
 * viewport. The observer is rebuilt whenever `canLoad` changes, and a new
 * observer reports its target immediately, so a short page that still shows
 * the sentinel after a load keeps loading until it fills the screen.
 */
export function useLoadOnScroll<T extends Element>(
  canLoad: boolean,
  loadMore: () => void,
  margin = "400px",
) {
  const ref = useRef<T>(null);
  const load = useRef(loadMore);
  useEffect(() => {
    load.current = loadMore;
  });

  useEffect(() => {
    const target = ref.current;
    if (!canLoad || !target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load.current();
      },
      { rootMargin: `0px 0px ${margin} 0px` },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [canLoad, margin]);

  return ref;
}
