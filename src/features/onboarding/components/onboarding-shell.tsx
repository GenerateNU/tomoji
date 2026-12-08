"use client";

import type { ReactNode } from "react";
import { Stepper } from "@/components/stepper";
import { cn } from "@/lib/utils";

/**
 * The two-column frame every step shares: the form on the left under the
 * stepper, and whatever the step shows on the right. The right pane is hidden
 * below `lg`, where the form takes the full width.
 *
 * The steps are passed in rather than read from one list, because creators and
 * companies onboard through different ones.
 */
export function OnboardingShell({
  steps,
  current,
  align = "center",
  children,
  aside,
  asideClassName,
  progress = "stepper",
}: {
  steps: readonly string[];
  /** Zero-based index of the step showing.  */
  current: number;
  /**
   * How far along the flow is: the labelled bars, or a plain "2/3" above the
   * heading, which is how the company flow's design shows it.
   */
  progress?: "stepper" | "counter";
  /**
   * Where the form sits in the column. A short step centred in the page drifts
   * far below the stepper, so those start near the top instead.
   */
  align?: "center" | "top";
  children: ReactNode;
  aside: ReactNode;
  /** The right pane's own background, which differs per step. */
  asideClassName?: string;
}) {
  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col bg-gray-0 px-6 py-10 sm:px-10">
        {progress === "stepper" && (
          <Stepper steps={[...steps]} current={current} className="mx-auto w-full max-w-xl" />
        )}
        <div
          className={cn(
            "flex flex-1 justify-center",
            align === "top" ? "items-start" : "items-center",
          )}
        >
          <div className={cn("w-full max-w-md", align === "top" ? "pt-[14vh]" : "py-12")}>
            {progress === "counter" && (
              <p className="mb-4 text-body-sm font-normal text-gray-500">
                {current + 1}/{steps.length}
              </p>
            )}
            {children}
          </div>
        </div>
      </div>
      <div
        className={cn(
          "hidden min-w-0 flex-1 items-center justify-center p-10 lg:flex",
          asideClassName,
        )}
      >
        {aside}
      </div>
    </div>
  );
}

/** The heading and supporting line each step opens with. */
export function StepHeading({
  title,
  description,
  size = "lg",
}: {
  title: string;
  /** Left out when the heading says enough on its own. */
  description?: string;
  size?: "md" | "lg";
}) {
  return (
    <div className="flex flex-col gap-2">
      <h1
        className={cn(
          "font-medium text-gray-950",
          size === "md" ? "text-heading-md" : "text-heading-lg",
        )}
      >
        {title}
      </h1>
      {description !== undefined && (
        <p className="text-body font-normal text-gray-500">{description}</p>
      )}
    </div>
  );
}
