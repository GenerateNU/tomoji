"use client";

import { useState, type ReactNode } from "react";
import {
  RiChat1Line,
  RiDoubleQuotesL,
  RiEyeLine,
  RiHeartLine,
  RiRefreshLine,
} from "@remixicon/react";
import { EmptyState } from "@/components/empty-state";
import { StatTile } from "@/components/stat-tile";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { IconComponent } from "@/lib/icons";
import { cn } from "@/lib/utils";
import type { Metric } from "./types";

export const ANALYTICS_METRICS: {
  value: Metric;
  label: string;
  icon: IconComponent;
}[] = [
  { value: "views", label: "Views", icon: RiEyeLine },
  { value: "likes", label: "Likes", icon: RiHeartLine },
  { value: "comments", label: "Comments", icon: RiChat1Line },
  { value: "reposts", label: "Reposts", icon: RiRefreshLine },
  { value: "quotes", label: "Quotes", icon: RiDoubleQuotesL },
];

/** Composes the shared tile with the supporting detail used by analytics. */
export function AnalyticsStat({
  label,
  value,
  detail,
  children,
  className,
}: {
  label: string;
  value: ReactNode;
  detail: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg bg-gray-0 px-5 py-4 shadow-page",
        className,
      )}
    >
      <StatTile
        label={label}
        value={value}
        className="rounded-none bg-transparent p-0 shadow-none!"
      />
      <p className="text-body-sm text-gray-500">{detail}</p>
      {children}
    </div>
  );
}

export function BudgetProgress({
  spent,
  budget,
  label,
}: {
  spent: number | null;
  budget: number | null;
  label: string;
}) {
  if (spent === null || budget === null || budget <= 0)
    return (
      <span aria-label={`${label} unavailable`} className="text-body-sm text-gray-500">
        —
      </span>
    );
  const percentage = (spent / budget) * 100;
  return (
    <Progress
      className="w-full"
      value={Math.min(100, Math.max(0, percentage))}
      aria-label={label}
      aria-valuetext={`${percentage.toFixed(1)}% of budget used`}
    />
  );
}

export function AnalyticsEmpty({ title, detail }: { title: string; detail: string }) {
  return (
    <EmptyState className="flex flex-col items-center gap-1 rounded-none bg-transparent px-4 py-8">
      <p className="text-body-lg font-medium text-gray-950">{title}</p>
      <p className="text-body-sm text-gray-500">{detail}</p>
    </EmptyState>
  );
}

export function useAnalyticsSort<T, K extends string>(
  rows: T[],
  values: Record<K, (row: T) => string | number | null>,
) {
  const [sort, setSort] = useState<{
    key: K;
    direction: "ascending" | "descending";
  } | null>(null);
  const sorted = sort
    ? [...rows].sort((left, right) => {
        const a = values[sort.key](left);
        const b = values[sort.key](right);
        // Unknown ratios stay last in either direction rather than looking like zero.
        if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
        const difference =
          typeof a === "number" && typeof b === "number"
            ? a - b
            : String(a).localeCompare(String(b));
        return sort.direction === "ascending" ? difference : -difference;
      })
    : rows;
  return {
    rows: sorted,
    headProps: (key: K) => ({
      sort: sort?.key === key ? sort.direction : ("unsorted" as const),
      onSort: () =>
        setSort((current) => ({
          key,
          direction:
            current?.key === key && current.direction === "ascending" ? "descending" : "ascending",
        })),
    }),
  };
}

export function weekLabel(at: number, includeYear = false) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(at);
}

/** A readable positive chart ceiling, even when every point is zero. */
export function chartCeiling(values: (number | null)[]) {
  const maximum = Math.max(0, ...values.filter((value): value is number => value !== null));
  if (maximum === 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(maximum));
  return Math.ceil(maximum / unit) * unit;
}

export function AnalyticsLoading({
  label = "Loading chart",
  compact = false,
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn("min-w-0 flex-1 space-y-4", !compact && "p-8 sm:p-16")}
    >
      {!compact && <Skeleton className="h-10 w-52" />}
      <Skeleton className="h-40 w-full" />
      <span className="sr-only">{label}…</span>
    </div>
  );
}

export function AnalyticsPartial() {
  return (
    <p role="status" className="mb-4 text-body-sm text-gray-500">
      Some records could not be included. These figures are partial.
    </p>
  );
}
