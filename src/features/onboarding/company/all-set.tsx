"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { HandOffScreen } from "./getting-ready";

/** How long the screen waits before moving on by itself. */
const SECONDS = 5;

/**
 * Shown once a company finishes onboarding. It moves on to Home after a short
 * countdown, which the button skips; the fill shows how long is left.
 */
export function AllSet({ firstName }: { firstName: string }) {
  const router = useRouter();
  // The countdown starts once; a new router object must not restart it.
  const goHome = useEffectEvent(() => router.replace("/"));
  const [left, setLeft] = useState(SECONDS);
  // Starts empty and fills across the countdown in one transition.
  const [filling, setFilling] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setFilling(true));
    const tick = setInterval(() => setLeft((current) => Math.max(current - 1, 0)), 1000);
    const leave = setTimeout(goHome, SECONDS * 1000);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(tick);
      clearTimeout(leave);
    };
  }, []);

  return (
    <HandOffScreen>
      <h1 className="text-heading-md font-medium text-gray-950">
        Welcome {firstName}, you&rsquo;re all set!
      </h1>
      <button
        type="button"
        onClick={() => router.replace("/")}
        className={cn(
          "relative mt-4 flex h-11 w-full items-center justify-center overflow-hidden rounded-sm bg-blue-primary/40 text-body font-medium text-gray-0",
          focusRing,
        )}
      >
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 bg-blue-primary transition-[width] ease-linear motion-reduce:transition-none"
          style={{ width: filling ? "100%" : "0%", transitionDuration: `${SECONDS}s` }}
        />
        <span className="relative">
          Let&rsquo;s go <span className="font-normal opacity-80">{left}s</span>
        </span>
      </button>
    </HandOffScreen>
  );
}
