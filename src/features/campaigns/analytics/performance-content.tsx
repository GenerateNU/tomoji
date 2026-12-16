"use client";

import { useState } from "react";
import { Chart } from "@/components/charts/line-chart";
import { FilterChip } from "@/components/filter-chip";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ANALYTICS_METRICS,
  AnalyticsEmpty,
  AnalyticsLoading,
  AnalyticsPartial,
  AnalyticsStat,
  chartCeiling,
  useAnalyticsSort,
  weekLabel,
} from "./analytics-shared";
import { formatCount, formatMetric, formatMoney } from "./data";
import type { Metric } from "./types";
import type { PerformanceHistory } from "@convex/models/campaignAnalyticsValidators";
import {
  OPPORTUNITY_BREAKDOWN,
  type AnalyticsBreakdown,
  type AnalyticsPresentationOverview,
} from "./analytics-presentation";

/** Metric selection and rendering shared by campaign and company analytics. */
export function PerformanceContent({
  overview: data,
  history,
  breakdown = OPPORTUNITY_BREAKDOWN,
}: {
  overview: AnalyticsPresentationOverview;
  history: PerformanceHistory | undefined;
  breakdown?: AnalyticsBreakdown;
}) {
  const [metric, setMetric] = useState<Metric>("views");
  const totals = data;
  const points = history?.points ?? [];
  const values = points.map((point) => point.metrics[metric]);
  const maximum = chartCeiling(values);
  const hasMetric = values.some((value) => value !== null && value > 0);
  const hasMissing = values.some((value) => value === null);
  const metricLabel = ANALYTICS_METRICS.find((item) => item.value === metric)!.label;
  const costPerThousand = (spent: number | null, views: number | null) =>
    spent !== null && views !== null && views > 0 ? (spent / views) * 1000 : null;
  const opportunities = useAnalyticsSort(data.opportunities, {
    title: (row) => row.title,
    posts: (row) => row.postCount,
    views: (row) => row.metrics.views,
    likes: (row) => row.metrics.likes,
    reposts: (row) => row.metrics.reposts,
    cost: (row) => costPerThousand(row.spentAmount, row.metrics.views),
  });

  return (
    <div className="flex min-w-0 flex-col gap-12">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {ANALYTICS_METRICS.map((item) => (
          <AnalyticsStat
            key={item.value}
            label={item.label}
            value={formatMetric(totals.metrics[item.value])}
            detail={
              item.value === "views"
                ? `across ${totals.postCount} ${totals.postCount === 1 ? "post" : "posts"}`
                : totals.metrics.views !== null &&
                    totals.metrics.views > 0 &&
                    totals.metrics[item.value] !== null
                  ? `${((totals.metrics[item.value]! / totals.metrics.views) * 100).toFixed(1)}% of views`
                  : "—"
            }
          />
        ))}
      </div>

      <section className="flex min-w-0 flex-col gap-6" aria-labelledby="performance-chart-heading">
        <div className="flex flex-wrap items-start gap-2.5" aria-label="Performance metric">
          {ANALYTICS_METRICS.map((item) => (
            <FilterChip
              key={item.value}
              selected={metric === item.value}
              onPressedChange={() => setMetric(item.value)}
              icon={item.icon}
              showClear={false}
              className="h-9 gap-2 px-4 text-body-sm [&>svg]:size-4"
            >
              {item.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-col gap-0.5" aria-live="polite">
          <h2 id="performance-chart-heading" className="text-body-lg font-medium text-gray-950">
            {formatMetric(totals.metrics[metric])} {metric}
          </h2>
          <p className="text-body text-gray-500">Total recorded {metric}</p>
        </div>
        {history?.isPartial && <AnalyticsPartial />}
        {history === undefined ? (
          <AnalyticsLoading compact />
        ) : hasMetric ? (
          <Chart
            compactLabels
            yAxisSide="right"
            aria-label={`${metricLabel} over time`}
            values={values}
            labels={points.map((point, index) =>
              index === 0 ||
              index === points.length - 1 ||
              index === Math.floor((points.length - 1) / 2)
                ? weekLabel(point.at)
                : "",
            )}
            pointLabels={points.map((point) => weekLabel(point.at, true))}
            yLabels={[formatCount(maximum), formatCount(maximum / 2), "0"]}
            min={0}
            max={maximum}
            format={formatCount}
            seriesLabel={metricLabel}
            className="p-0 shadow-none!"
          />
        ) : (
          <AnalyticsEmpty
            title={hasMissing ? `${metricLabel} history unavailable` : `No ${metric} yet`}
            detail={
              hasMissing
                ? "History appears as post metrics are collected."
                : `${metricLabel} show up once creators’ posts go live.`
            }
          />
        )}
        {hasMetric && hasMissing && (
          <p className="text-body-xs text-gray-500">Gaps indicate unavailable historical totals.</p>
        )}
      </section>

      <div className="min-w-0">
        <TableCard
          bare
          data-analytics-table="performance"
          title={breakdown.title}
          count={opportunities.rows.length}
          className="[&_table]:min-w-190"
        >
          <TableHeader>
            <TableHead className="w-[27%]" {...opportunities.headProps("title")}>
              {breakdown.singular}
            </TableHead>
            <TableHead className="w-[11%]" {...opportunities.headProps("posts")}>
              Posts
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("views")}>
              Views
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("likes")}>
              Likes
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("reposts")}>
              Reposts
            </TableHead>
            <TableHead className="w-[23%]" {...opportunities.headProps("cost")}>
              Cost per 1K views
            </TableHead>
          </TableHeader>
          <TableBody>
            {opportunities.rows.map((row) => {
              const cost = costPerThousand(row.spentAmount, row.metrics.views);
              return (
                <TableRow key={row.id ?? "unattributed"}>
                  <TableCell title={row.title}>{row.title}</TableCell>
                  <TableCell>{row.postCount}</TableCell>
                  <TableCell>{formatMetric(row.metrics.views)}</TableCell>
                  <TableCell>{formatMetric(row.metrics.likes)}</TableCell>
                  <TableCell>{formatMetric(row.metrics.reposts)}</TableCell>
                  <TableCell>{cost === null ? "—" : formatMoney(cost, data.currency)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </TableCard>
        {opportunities.rows.length === 0 && (
          <AnalyticsEmpty
            title={breakdown.emptyTitle}
            detail="Performance breaks down here once posts go live."
          />
        )}
      </div>
    </div>
  );
}
