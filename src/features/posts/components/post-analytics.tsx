"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState, type ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { SelectField } from "@/components/select-field";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCachedSummary } from "@/features/earnings/hooks/use-cached-summary";
import {
  RANGE_CAPTIONS,
  RANGE_OPTIONS,
  rangeStarts,
  type EarningsRange,
} from "@/features/earnings/lib/earnings-range";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  ENGAGEMENT_LABELS,
  formatCompactCount,
  formatCount,
  type EngagementMetric,
} from "../lib/post-list";
import { RunningTotalChart, RunningTotalChartSkeleton } from "./running-total-chart";

type HistoryMetric = EngagementMetric | "views";
type Metric = HistoryMetric | "earnings";

// The design's order. Each tab charts its own per-day amounts over the chosen range.
const TABS: { value: Metric; label: string }[] = [
  { value: "likes", label: "Likes" },
  { value: "views", label: "Views" },
  { value: "comments", label: "Comments" },
  { value: "reposts", label: "Reposts" },
  { value: "quotes", label: "Quotes" },
  { value: "earnings", label: "Earnings" },
];

/** Totals across the creator's posts, each charted per day over a chosen range. */
export function PostAnalytics() {
  const [metric, setMetric] = useState<Metric>("likes");
  const [range, setRange] = useState<EarningsRange>("month");
  // Fixed when the page opens so the query's arguments stay the same between renders.
  const [now] = useState(() => new Date());
  // Tabs mount on first visit and then stay mounted (hidden), so going back to
  // one shows its chart as it was instead of remounting and loading again.
  const [visited, setVisited] = useState<ReadonlySet<Metric>>(() => new Set([metric]));
  const select = (next: Metric) => {
    setMetric(next);
    setVisited((seen) => (seen.has(next) ? seen : new Set(seen).add(next)));
  };

  return (
    <section aria-labelledby="post-analytics" className="flex flex-col gap-4">
      <h2 id="post-analytics" className="text-body-lg font-medium text-gray-950">
        Post analytics
      </h2>
      <Tabs value={metric} onValueChange={(next) => select(next as Metric)}>
        <TabsList aria-label="Metric" className="overflow-x-auto">
          {TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((tab) => (
          <TabsContent key={tab.value} value={tab.value} keepMounted className="pt-6">
            {visited.has(tab.value) && (
              // A failed read replaces only this chart; changing the range retries.
              <ErrorBoundary
                key={`${tab.value}-${range}`}
                fallback={() => (
                  <p role="alert" className="py-16 text-center text-body-sm text-gray-500">
                    We couldn’t load these analytics. Try another range, or reload the page.
                  </p>
                )}
              >
                {tab.value === "earnings" ? (
                  <EarningsPanel range={range} onRangeChange={setRange} now={now} />
                ) : (
                  <HistoryPanel
                    metric={tab.value}
                    range={range}
                    onRangeChange={setRange}
                    now={now}
                  />
                )}
              </ErrorBoundary>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}

function HistoryPanel({
  metric,
  range,
  onRangeChange,
  now,
}: RangeProps & { metric: HistoryMetric; now: Date }) {
  const { from } = rangeStarts(range, now);
  const history = useQuery(api.posts.viewHistory, { from, metric });
  const label = metric === "views" ? "Views" : ENGAGEMENT_LABELS[metric];
  return (
    <Panel
      value={history === undefined ? undefined : formatCount(history.total)}
      caption={`Total ${label.toLowerCase()} ${RANGE_CAPTIONS[range]}`}
      range={<RangeSelect range={range} onRangeChange={onRangeChange} />}
      chart={
        history === undefined ? (
          <RunningTotalChartSkeleton />
        ) : (
          <RunningTotalChart
            events={history.views}
            from={from}
            now={now}
            label={label}
            format={formatCount}
            formatAxis={formatCompactCount}
            perDay
          />
        )
      }
      note={history?.isPartial ? "Showing the most recent counts. Pick a shorter range." : null}
    />
  );
}

function EarningsPanel({ range, onRangeChange, now }: RangeProps & { now: Date }) {
  const { summary, isStale, starts } = useCachedSummary(range, now);
  return (
    <Panel
      value={summary === undefined ? undefined : formatMoney(summary.total)}
      caption={`Total earnings ${RANGE_CAPTIONS[range]}`}
      range={<RangeSelect range={range} onRangeChange={onRangeChange} />}
      stale={isStale}
      chart={
        summary === undefined ? (
          <RunningTotalChartSkeleton />
        ) : (
          <RunningTotalChart
            events={summary.earnings}
            from={starts.from}
            now={now}
            label="Earnings"
            format={formatMoney}
            perDay
          />
        )
      }
      note={
        summary?.isPartial
          ? "Showing your most recent 2,000 payouts. Pick a shorter range to see all of them."
          : null
      }
    />
  );
}

type RangeProps = { range: EarningsRange; onRangeChange: (range: EarningsRange) => void };

function RangeSelect({ range, onRangeChange }: RangeProps) {
  return (
    <SelectField
      // The design has no visible label; screen readers still need one.
      label={<span className="sr-only">Analytics range</span>}
      options={RANGE_OPTIONS}
      value={range}
      onValueChange={(next) => next && onRangeChange(next as EarningsRange)}
      className="w-50 gap-0"
    />
  );
}

function Panel({
  value,
  caption,
  range,
  chart,
  note,
  stale = false,
}: {
  /** Undefined while loading. */
  value: string | undefined;
  caption: string;
  range: ReactNode;
  chart: ReactNode;
  note?: string | null;
  stale?: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div
          aria-busy={value === undefined || stale}
          className={cn("flex flex-col gap-1", stale && "opacity-60 transition-opacity")}
        >
          {value === undefined ? (
            <Skeleton className="h-10 w-36" />
          ) : (
            <p className="text-heading-lg text-gray-950">{value}</p>
          )}
          <p className="text-body-sm text-gray-500">{caption}</p>
        </div>
        {range}
      </div>
      <div className={cn(stale && "opacity-60 transition-opacity")}>{chart}</div>
      {note && <p className="text-body-xs text-gray-500">{note}</p>}
    </div>
  );
}
