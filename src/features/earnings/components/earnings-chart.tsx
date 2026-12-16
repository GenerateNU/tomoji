"use client";

import type { PayoutSummary } from "@convex/models/payoutSummaries";
import { LineChart } from "@/components/charts/line-chart";
import { LegendItem } from "@/components/charts/legend";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { RANGE_CAPTIONS, type EarningsRange } from "../lib/earnings-range";
import { earningsSeries } from "../lib/earnings-series";

/**
 * The running-total chart for one range of `payouts.summary`, with a skeleton
 * while it loads and a note when the summary is partial. Shared by the Earnings
 * page and Home's earnings card.
 */
export function EarningsChart({
  summary,
  isStale,
  from,
  now,
  range,
  className,
}: {
  summary: PayoutSummary | undefined;
  isStale: boolean;
  from: number | null;
  now: Date;
  range: EarningsRange;
  className?: string;
}) {
  const series = summary ? earningsSeries(summary.earnings, from, now) : null;
  return (
    <>
      {series === null ? (
        <Skeleton className="h-52 w-full" />
      ) : (
        <LineChart
          aria-label={`Earnings ${RANGE_CAPTIONS[range]}`}
          values={series.values}
          labels={series.labels}
          pointLabels={series.pointLabels}
          yLabels={series.yLabels}
          min={series.min}
          max={series.max}
          legend={<LegendItem>Earnings</LegendItem>}
          seriesLabel="Earnings"
          format={formatMoney}
          className={cn(className, isStale && "opacity-60 transition-opacity")}
        />
      )}
      {summary?.isPartial && (
        <p className="text-body-xs text-gray-500">
          Showing your most recent 2,000 payouts. Pick a shorter range to see all of them.
        </p>
      )}
    </>
  );
}
