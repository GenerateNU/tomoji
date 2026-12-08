"use client";

import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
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
  AnalyticsLoading,
  AnalyticsPartial,
  AnalyticsStat,
  BudgetProgress,
  chartCeiling,
  useAnalyticsSort,
  weekLabel,
} from "./analytics-shared";
import { formatMetric, formatMoney, formatAmount, spendRange } from "./data";
import type { AnalyticsOverview } from "./api-types";

const RANGES = [4, 6, 12].map((weeks) => ({
  value: String(weeks),
  label: `Past ${weeks} weeks`,
}));

export function SpendTab({
  campaignId,
  overview: data,
  now,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
  now: number;
}) {
  const [weeks, setWeeks] = useState("6");
  const totals = data;
  const history = useQuery(api.campaignAnalytics.spendHistory, {
    campaignId,
    ...spendRange(now, Number(weeks)),
  });
  const points = history?.points ?? [];
  const lastWeek = points.at(-1)?.spentAmount ?? null;
  const hasSpend = points.some((point) => point.spentAmount !== null && point.spentAmount > 0);
  const hasMissingSpend = history?.isPartial || points.some((point) => point.spentAmount === null);
  const money = (amount: number | null) => formatAmount(amount, data.currency);
  const axisMoney = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: data.currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(amount / 100);
  const maximum = chartCeiling(points.map((point) => point.spentAmount));
  const baseDetail =
    data.spentAmount === null
      ? "Payment data unavailable"
      : `across ${data.paidPostCount} ${data.paidPostCount === 1 ? "post" : "posts"}`;
  const opportunities = useAnalyticsSort(data.opportunities, {
    title: (row) => row.title,
    creators: (row) => row.creatorCount,
    base: (row) => row.baseAmount,
    cpm: (row) => row.cpmAmount,
    spent: (row) => row.spentAmount,
    budget: (row) =>
      row.spentAmount !== null && data.budgetAmount > 0
        ? row.spentAmount / data.budgetAmount
        : null,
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
            totals.metrics.views === null
              ? "Views unavailable"
              : totals.metrics.views > 0
                ? `${formatMetric(totals.metrics.views)} views`
                : "no views yet"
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
        <p className="-mt-3 text-body text-gray-500">
          <span className="text-gray-950">{history === undefined ? "—" : money(lastWeek)}</span>{" "}
          spent this week
        </p>
        {history?.isPartial && <AnalyticsPartial />}
        {history === undefined ? (
          <AnalyticsLoading compact />
        ) : hasSpend ? (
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
            format={(amount) => formatMoney(amount, data.currency)}
            seriesLabel={`Spend (${data.currency})`}
            className="p-0 shadow-none!"
          />
        ) : (
          <AnalyticsEmpty
            title={hasMissingSpend ? "Spend history unavailable" : "No spend yet"}
            detail={
              hasMissingSpend
                ? "Complete payment records are needed to show weekly spend."
                : "Weekly spend appears once creators are paid."
            }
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
              <TableRow key={row.id ?? "unattributed"}>
                <TableCell title={row.title}>{row.title}</TableCell>
                <TableCell>{row.creatorCount}</TableCell>
                <TableCell>{money(row.baseAmount)}</TableCell>
                <TableCell>{money(row.cpmAmount)}</TableCell>
                <TableCell>{money(row.spentAmount)}</TableCell>
                <TableCell type="custom">
                  <BudgetProgress
                    spent={row.spentAmount}
                    budget={data.budgetAmount}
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
