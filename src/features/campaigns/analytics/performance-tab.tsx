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
  AnalyticsStat,
  chartCeiling,
  useAnalyticsSort,
  weekLabel,
} from "./analytics-shared";
import { formatCount, formatMoney, groupOpportunities, summarizePosts } from "./data";
import type { CampaignAnalyticsData, Metric } from "./types";

export function PerformanceTab({ data }: { data: CampaignAnalyticsData }) {
  const [metric, setMetric] = useState<Metric>("views");
  const totals = summarizePosts(data.posts);
  const points = [...data.dailyMetrics].sort((a, b) => a.at - b.at).slice(-42);
  const lastWeek = points.slice(-7);
  const lastWeekTotal = lastWeek.reduce((sum, point) => sum + point.metrics[metric], 0);
  const values = points.map((point) => point.metrics[metric]);
  const maximum = chartCeiling(values);
  const hasMetric = values.some((value) => value > 0);
  const metricLabel = ANALYTICS_METRICS.find((item) => item.value === metric)!.label;
  const costPerThousand = (spent: number, views: number) =>
    views > 0 ? (spent / views) * 1000 : null;
  const opportunities = useAnalyticsSort(groupOpportunities(data.posts, data.opportunities), {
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
            value={formatCount(totals.metrics[item.value])}
            detail={
              item.value === "views"
                ? `across ${totals.postCount} ${totals.postCount === 1 ? "post" : "posts"}`
                : totals.metrics.views > 0
                  ? `${((totals.metrics[item.value] / totals.metrics.views) * 100).toFixed(1)}% of views`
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
              className="h-9 gap-2 px-3 text-body-sm [&>svg]:size-4"
            >
              {item.label}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-col gap-0.5" aria-live="polite">
          <h2 id="performance-chart-heading" className="text-body-lg font-medium text-gray-950">
            {formatCount(lastWeekTotal)} {metric}
          </h2>
          <p className="text-body text-gray-500">
            {hasMetric && lastWeek.length > 0
              ? `week of ${weekLabel(lastWeek[0].at, true)}`
              : `no ${metric} yet`}
          </p>
        </div>
        {hasMetric ? (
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
            title={`No ${metric} yet`}
            detail={`${metricLabel} show up once creators’ posts go live.`}
          />
        )}
      </section>

      <div className="min-w-0">
        <TableCard
          bare
          title="By opportunity"
          count={opportunities.rows.length}
          className="[&_table]:min-w-190"
        >
          <TableHeader>
            <TableHead className="w-[27%]" {...opportunities.headProps("title")}>
              Opportunity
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
                <TableRow key={row.id}>
                  <TableCell title={row.title}>{row.title}</TableCell>
                  <TableCell>{row.postCount}</TableCell>
                  <TableCell>{formatCount(row.metrics.views)}</TableCell>
                  <TableCell>{formatCount(row.metrics.likes)}</TableCell>
                  <TableCell>{formatCount(row.metrics.reposts)}</TableCell>
                  <TableCell>{cost === null ? "—" : formatMoney(cost, data.currency)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </TableCard>
        {opportunities.rows.length === 0 && (
          <AnalyticsEmpty
            title="No opportunities yet"
            detail="Performance breaks down here once posts go live."
          />
        )}
      </div>
    </div>
  );
}
