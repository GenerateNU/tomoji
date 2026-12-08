"use client";

import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
// A retry remount must create fresh subscriptions instead of restoring cached errors.
// eslint-disable-next-line no-restricted-imports
import { useQuery } from "convex/react";
import { ErrorBoundary } from "@/components/error-boundary";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AnalyticsFreshness } from "@/features/campaigns/analytics/analytics-freshness";
import {
  AnalyticsLoading,
  AnalyticsPartial,
} from "@/features/campaigns/analytics/analytics-shared";
import { analyticsRange, spendRange } from "@/features/campaigns/analytics/data";
import { PerformanceContent } from "@/features/campaigns/analytics/performance-content";
import { CompanyPostsTab } from "@/features/campaigns/analytics/posts-tab";
import { SpendContent } from "@/features/campaigns/analytics/spend-content";
import { RequireAccount } from "@/features/users/components/require-account";
import { useNow } from "@/hooks/use-now";
import { companyAnalyticsPeriod, type AnalyticsPeriod } from "./period";

type Overview = FunctionReturnType<typeof api.companyAnalytics.overview>;
type Filters = { campaignId?: Id<"campaigns">; from: number | null; to?: number };

const BREAKDOWN = {
  title: "By campaign",
  singular: "Campaign",
  emptyTitle: "No campaigns yet",
  budgetLabel: "Company budget used",
};
const PERIODS = [
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

export function CompanyAnalytics() {
  const [attempt, setAttempt] = useState(0);
  return (
    <RequireAccount
      role="company"
      next="/analytics"
      wrongRole="Company analytics is available to company accounts."
      loading="Loading company analytics"
    >
      <ErrorBoundary
        key={attempt}
        fallback={() => (
          <section className="space-y-4 px-4 py-8 sm:px-8 lg:p-16" role="alert">
            <h1 className="text-heading-lg">Analytics unavailable</h1>
            <p className="text-body text-gray-500">
              We couldn’t load your company’s analytics. Please try again.
            </p>
            <Button onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
          </section>
        )}
      >
        <CompanyAnalyticsContent />
      </ErrorBoundary>
    </RequireAccount>
  );
}

function CompanyAnalyticsContent() {
  const now = useNow();
  const [campaign, setCampaign] = useState<{ id: string; title: string }>({
    id: "all",
    title: "All campaigns",
  });
  const [period, setPeriod] = useState<AnalyticsPeriod>("month");
  const range = companyAnalyticsPeriod(period, now);
  const filters: Filters = {
    ...(campaign.id === "all" ? {} : { campaignId: campaign.id as Id<"campaigns"> }),
    from: range.from,
    // Lifetime totals include historical records whose publication/transfer date is unavailable.
    ...(period === "all" ? {} : { to: range.to }),
  };
  const overview = useQuery(api.companyAnalytics.overview, filters);
  const campaigns = overview?.campaignOptions.map(({ id, title }) => ({ value: id, label: title }));
  const campaignOptions = [
    { value: "all", label: "All campaigns" },
    ...(campaigns ??
      (campaign.id === "all" ? [] : [{ value: campaign.id, label: campaign.title }])),
  ];

  return (
    <section
      data-company-analytics
      className="min-w-0 flex-1 bg-gray-0 px-4 py-8 sm:px-8 lg:p-16"
      aria-labelledby="company-analytics-heading"
    >
      <header className="mb-8 flex flex-wrap items-start justify-between gap-6">
        <div className="flex flex-col gap-2">
          <h1
            id="company-analytics-heading"
            className="text-heading-lg leading-[normal] text-gray-950"
          >
            Analytics
          </h1>
          {overview ? (
            <AnalyticsFreshness {...overview} now={now} />
          ) : (
            <div aria-hidden className="h-6 w-52 animate-pulse rounded bg-gray-50" />
          )}
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <SelectField
            label="Campaign"
            value={campaign.id}
            options={campaignOptions}
            onValueChange={(id) => {
              const choice = campaignOptions.find((option) => option.value === id);
              if (choice) setCampaign({ id: choice.value, title: choice.label });
            }}
            className="min-w-0 sm:w-50 [&>label]:sr-only"
          />
          <SelectField
            label="Period"
            value={period}
            options={PERIODS}
            onValueChange={(value) => {
              if (value === "week" || value === "month" || value === "all") setPeriod(value);
            }}
            className="min-w-0 sm:w-50 [&>label]:sr-only"
          />
        </div>
      </header>
      {overview?.isPartial && <AnalyticsPartial />}
      <Tabs defaultValue="spend" className="gap-8">
        <TabsList aria-label="Company analytics">
          <TabsTrigger value="spend">Spend</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="posts">
            Posts <TabsCount>{overview?.postCount ?? "—"}</TabsCount>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="spend">
          {overview ? (
            <CompanySpend overview={overview} campaignId={filters.campaignId} now={now} />
          ) : (
            <AnalyticsLoading />
          )}
        </TabsContent>
        <TabsContent value="performance">
          {overview ? (
            <CompanyPerformance overview={overview} filters={filters} now={now} />
          ) : (
            <AnalyticsLoading />
          )}
        </TabsContent>
        <TabsContent value="posts">
          {overview ? (
            <CompanyPostsTab
              key={JSON.stringify(filters)}
              {...filters}
              overview={overview}
              now={now}
            />
          ) : (
            <AnalyticsLoading />
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}

function CompanySpend({
  overview,
  campaignId,
  now,
}: {
  overview: Overview;
  campaignId?: Id<"campaigns">;
  now: number;
}) {
  const [weeks, setWeeks] = useState("6");
  const history = useQuery(api.companyAnalytics.spendHistory, {
    ...(campaignId ? { campaignId } : {}),
    ...spendRange(now, Number(weeks)),
  });
  return (
    <SpendContent
      overview={{ ...overview, opportunities: overview.campaigns }}
      history={history}
      weeks={weeks}
      onWeeksChange={setWeeks}
      breakdown={BREAKDOWN}
    />
  );
}

function CompanyPerformance({
  overview,
  filters,
  now,
}: {
  overview: Overview;
  filters: Filters;
  now: number;
}) {
  const history = useQuery(api.companyAnalytics.performanceHistory, {
    ...(filters.campaignId ? { campaignId: filters.campaignId } : {}),
    ...analyticsRange(now, 42),
    ...(filters.from === null ? {} : { from: filters.from }),
    postedFrom: filters.from,
  });
  return (
    <PerformanceContent
      overview={{ ...overview, opportunities: overview.campaigns }}
      history={history}
      breakdown={BREAKDOWN}
    />
  );
}
