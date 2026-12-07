"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** How long a change counts to its new value, as in the hi-fi library. */
export const ANIMATED_NUMBER_MS = 450;

/** The hi-fi library's easing: slow at both ends. */
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

type AnimationOptions = { duration?: number; easing?: (t: number) => number };

/**
 * Numbers that count from their last value to a new one over `duration`. The
 * first render shows the value as is; a change of how many numbers there are,
 * a zero duration, or reduced motion jumps straight there.
 */
export function useAnimatedNumbers(
  values: number[],
  { duration = ANIMATED_NUMBER_MS, easing = easeInOut }: AnimationOptions = {},
): number[] {
  const key = values.join(",");
  const [shown, setShown] = useState(() => [...values]);
  const current = useRef([...values]);
  const lastKey = useRef(key);
  const options = useRef({ duration, easing });

  useEffect(() => {
    options.current = { duration, easing };
  });

  useEffect(() => {
    if (key === lastKey.current) return;
    lastKey.current = key;
    const target = key === "" ? [] : key.split(",").map(Number);
    const from = current.current;
    const show = (next: number[]) => {
      current.current = next;
      setShown(next);
    };
    const { duration, easing } = options.current;
    if (
      from.length !== target.length ||
      duration <= 0 ||
      (typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      show(target);
      return;
    }
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = easing(progress);
      show(progress === 1 ? target : target.map((to, i) => from[i] + (to - from[i]) * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [key]);

  return shown;
}

/** One number that counts to new values. See `useAnimatedNumbers`. */
export function useAnimatedNumber(value: number, options?: AnimationOptions): number {
  return useAnimatedNumbers([value], options)[0] ?? value;
}

/**
 * Hi-fi "Animated Number": a number that counts to its new value when it
 * changes, e.g. `<AnimatedNumber value={cents} format={formatMoney} />`.
 * While counting, screen readers get only the final value.
 */
export function AnimatedNumber({
  value,
  format,
  duration,
  easing,
  className,
  ...props
}: Omit<ComponentProps<"span">, "children"> &
  AnimationOptions & {
    value: number;
    /** Formats each frame; defaults to the value's own decimal places. */
    format?: (value: number) => string;
  }) {
  const shown = useAnimatedNumber(value, { duration, easing });
  const display = format ?? defaultFormat(value);
  const counting = shown !== value;
  return (
    <span className={cn("tabular-nums", className)} {...props}>
      {counting ? (
        <>
          <span aria-hidden>{display(shown)}</span>
          <span className="sr-only">{display(value)}</span>
        </>
      ) : (
        display(value)
      )}
    </span>
  );
}

function defaultFormat(value: number) {
  const decimals = Number.isInteger(value)
    ? 0
    : Math.min(2, (String(value).split(".")[1] ?? "").length);
  return (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
