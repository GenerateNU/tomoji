"use client";

import { useState } from "react";
import { BarChart } from "@/components/charts/bar-chart";
import { SelectField } from "@/components/select-field";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AnalyticsEmpty,
  AnalyticsStat,
  BudgetProgress,
  chartCeiling,
  useAnalyticsSort,
  weekLabel,
} from "./analytics-shared";
import { formatCount, formatMoney, groupOpportunities, summarizePosts } from "./data";
import type { CampaignAnalyticsData } from "./types";

const RANGES = [4, 6, 12].map((weeks) => ({ value: String(weeks), label: `Past ${weeks} weeks` }));

export function SpendTab({ data }: { data: CampaignAnalyticsData }) {
  const [weeks, setWeeks] = useState("6");
  const totals = summarizePosts(data.posts);
  const history = [...data.history].sort((a, b) => a.at - b.at);
  const points = history.slice(-Number(weeks));
  const lastWeek = history.at(-1)?.spentAmount ?? 0;
  const hasSpend = points.some((point) => point.spentAmount > 0);
  const money = (amount: number) => formatMoney(amount, data.currency);
  const axisMoney = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: data.currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(amount / 100);
  const maximum = chartCeiling(points.map((point) => point.spentAmount));
  const paidPosts = data.posts.filter((post) => post.baseAmount > 0);
  const baseDetail = `across ${paidPosts.length} ${paidPosts.length === 1 ? "post" : "posts"}`;
  const opportunities = useAnalyticsSort(groupOpportunities(data.posts, data.opportunities), {
    title: (row) => row.title,
    creators: (row) => row.creatorCount,
    base: (row) => row.baseAmount,
    cpm: (row) => row.cpmAmount,
    spent: (row) => row.spentAmount,
    budget: (row) => (row.budgetAmount > 0 ? row.spentAmount / row.budgetAmount : null),
  });

  return (
    <div className="flex min-w-0 flex-col gap-12">
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <AnalyticsStat
          label="Spent"
          value={money(totals.spentAmount)}
          detail={`of ${money(data.budgetAmount)} budget`}
        >
          <BudgetProgress
            spent={totals.spentAmount}
            budget={data.budgetAmount}
            label="Campaign budget used"
          />
        </AnalyticsStat>
        <AnalyticsStat label="Base Payments" value={money(totals.baseAmount)} detail={baseDetail} />
        <AnalyticsStat
          label="CPM earnings"
          value={money(totals.cpmAmount)}
          detail={
            totals.metrics.views > 0 ? `${formatCount(totals.metrics.views)} views` : "no views yet"
          }
        />
      </div>

      <section className="flex min-w-0 flex-col gap-4" aria-labelledby="spend-per-week-heading">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <h2 id="spend-per-week-heading" className="text-body-lg font-medium text-gray-950">
            Spend per week
          </h2>
          <SelectField
            label="Range"
            options={RANGES}
            value={weeks}
            onValueChange={(value) => value && setWeeks(value)}
            className="w-full sm:w-50 sm:shrink-0 [&>label]:sr-only"
          />
        </div>
        <p className="text-body text-gray-950">{money(lastWeek)} spent this week</p>
        {hasSpend ? (
          <BarChart
            fluidBars
            compactLabels
            yAxisSide="right"
            aria-label={`Spend per week, past ${weeks} weeks, in ${data.currency}`}
            values={points.map((point) => point.spentAmount)}
            labels={points.map((point) => weekLabel(point.at))}
            pointLabels={points.map((point) => `Week of ${weekLabel(point.at, true)}`)}
            yLabels={[axisMoney(maximum), axisMoney(maximum / 2), axisMoney(0)]}
            min={0}
            max={maximum}
            format={money}
            seriesLabel={`Spend (${data.currency})`}
            className="p-0 shadow-none!"
          />
        ) : (
          <AnalyticsEmpty
            title="No spend yet"
            detail="Weekly spend shows up once creators’ posts go live."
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
            <TableHead className="w-[28%]" {...opportunities.headProps("title")}>
              Opportunity
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("creators")}>
              Creators
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("base")}>
              Base
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("cpm")}>
              CPM
            </TableHead>
            <TableHead className="w-[13%]" {...opportunities.headProps("spent")}>
              Spent
            </TableHead>
            <TableHead className="w-[20%]" {...opportunities.headProps("budget")}>
              Budget used
            </TableHead>
          </TableHeader>
          <TableBody>
            {opportunities.rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell title={row.title}>{row.title}</TableCell>
                <TableCell>{row.creatorCount}</TableCell>
                <TableCell>{money(row.baseAmount)}</TableCell>
                <TableCell>{money(row.cpmAmount)}</TableCell>
                <TableCell>{money(row.spentAmount)}</TableCell>
                <TableCell type="custom">
                  <BudgetProgress
                    spent={row.spentAmount}
                    budget={row.budgetAmount}
                    label={`${row.title} budget used`}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TableCard>
        {opportunities.rows.length === 0 && (
          <AnalyticsEmpty
            title="No opportunities yet"
            detail="Spend breaks down here once creators are paid."
          />
        )}
      </div>
    </div>
  );
}
