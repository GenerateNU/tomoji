"use client";

import { LineChart } from "@/components/charts/line-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { earningsSeries } from "@/features/earnings/lib/earnings-series";
import { cn } from "@/lib/utils";

/**
 * A running total per local day from `from` (or the first event) to today, for
 * a figure with history: views from X counts, or earnings from payouts.
 */
export function RunningTotalChart({
  events,
  from,
  now,
  label,
  format,
  formatAxis,
  perDay = false,
  className,
}: {
  /** Increases, oldest first. */
  events: { at: number; amount: number }[];
  from: number | null;
  now: Date;
  /** Names the series, e.g. "Views". */
  label: string;
  format: (value: number) => string;
  formatAxis?: (value: number) => string;
  /** Chart each day's amount rather than the running total. */
  perDay?: boolean;
  className?: string;
}) {
  const series = earningsSeries(events, from, now, formatAxis, perDay);
  return (
    <LineChart
      aria-label={label}
      values={series.values}
      labels={series.labels}
      pointLabels={series.pointLabels}
      yLabels={series.yLabels}
      min={series.min}
      max={series.max}
      seriesLabel={label}
      format={format}
      className={cn("p-0 shadow-none", className)}
    />
  );
}

/**
 * Holds the chart's place while it loads. Matches the rendered chart's height
 * (136px plot, 16px gap, 16px axis labels) so the page doesn't jump when it arrives.
 */
export function RunningTotalChartSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("h-42 w-full", className)} />;
}
