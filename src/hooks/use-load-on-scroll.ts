"use client";

import { useEffect, useRef, useState } from "react";

/** Calls `loadMore` after a short pause once the returned element is in view. */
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
