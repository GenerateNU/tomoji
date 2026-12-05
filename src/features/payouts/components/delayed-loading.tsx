"use client";

import { useEffect, useState, type ReactNode } from "react";

// Loads quicker than this show no loading state at all, so it doesn't flash.
const LOADING_DELAY_MS = 400;

/**
 * Holds a loading state's space but keeps it invisible until loading has taken
 * a moment, so quick loads go straight from blank to data with no flash.
 */
export function DelayedLoading({ children }: { children: ReactNode }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return <div className={show ? undefined : "invisible"}>{children}</div>;
}
