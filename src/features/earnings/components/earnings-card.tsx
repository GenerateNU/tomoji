"use client";

import { api } from "@convex/_generated/api";
import Link from "next/link";
import { useState } from "react";
import { Banner } from "@/components/banner";
import { Panel } from "@/components/panel";
import { SelectField } from "@/components/select-field";
import { Tag } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { useStableQuery } from "@/hooks/use-stable-query";
import {
  RANGE_CAPTIONS,
  RANGE_OPTIONS,
  formatChange,
  percentChange,
  rangeStarts,
  type EarningsRange,
} from "../lib/earnings-range";
import { EarningsChart } from "./earnings-chart";

/**
 * Home's earnings: the total for a range, its change from the previous one,
 * and the same running-total chart as the Earnings page. A dismissible note
 * cheers the creator on when they're ahead of the previous week or month.
 */
export function EarningsCard() {
  const [range, setRange] = useState<EarningsRange>("month");
  // Fixed when Home opens so the query's arguments stay the same between renders.
  const [now] = useState(() => new Date());
  const starts = rangeStarts(range, now);
  // While another range loads, the last one stays on screen, dimmed.
  const { data: summary, isStale } = useStableQuery(api.payouts.summary, starts);
  // Per range, so dismissing "ahead of last month" doesn't hide the weekly one.
  const [dismissed, setDismissed] = useState<Set<EarningsRange>>(() => new Set());

  const change = summary ? percentChange(summary.total, summary.previousTotal) : null;
  const trend = change === null ? null : formatChange(change);
  const ahead = change !== null && change > 0 && range !== "all" && !dismissed.has(range);

  return (
    <Panel
      title="Earnings"
      description={`Total earnings ${RANGE_CAPTIONS[range]}`}
      actions={
        <SelectField
          // The design has no visible label; screen readers still need one.
          label={<span className="sr-only">Earnings range</span>}
          options={RANGE_OPTIONS}
          value={range}
          onValueChange={(next) => next && setRange(next as EarningsRange)}
          className="w-40 shrink-0 gap-0 sm:w-50"
        />
      }
    >
      {ahead && (
        <Banner onClose={() => setDismissed((current) => new Set(current).add(range))}>
          Way to go! You&apos;re making more than you made last {range}.
        </Banner>
      )}
      <div
        aria-busy={summary === undefined || isStale}
        className={cn("flex flex-col gap-1", isStale && "opacity-60 transition-opacity")}
      >
        {summary === undefined ? (
          <Skeleton className="h-9 w-36" />
        ) : (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* Figma: 28px medium, gray-950. */}
            <span className="text-heading-md text-gray-950">{formatMoney(summary.total)}</span>
            {trend && (
              <Tag tone={trend.direction === "up" ? "primary" : "destructive"}>
                <span className="sr-only">{trend.direction === "up" ? "Up" : "Down"} </span>
                {trend.text}
                <span className="sr-only"> from the previous {range}</span>
              </Tag>
            )}
          </p>
        )}
        <p className="text-body-sm text-gray-500">Total {RANGE_CAPTIONS[range]}</p>
      </div>
      <EarningsChart
        summary={summary}
        isStale={isStale}
        from={starts.from}
        now={now}
        range={range}
      />
      <Link
        href="/earnings"
        className={buttonVariants({ variant: "primary-subtle", className: "self-start" })}
      >
        View all earnings
      </Link>
    </Panel>
  );
}
