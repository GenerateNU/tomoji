"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Whether the returned element has come near the viewport, latched once it
 * has. For work a long list should only do for the rows someone actually
 * reaches — fetching a private video's URL, say, which costs a request per row.
 *
 * `rootMargin` starts that work slightly before the row is on screen, so it is
 * usually finished by the time it is. Without an observer (an older browser,
 * or a test environment) everything counts as seen, which is how these lists
 * behaved before. Attach the ref to an element that always renders.
 */
export function useInView<T extends Element>(rootMargin = "300px") {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    const target = ref.current;
    if (seen || target === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [seen, rootMargin]);

  return [ref, seen] as const;
}
