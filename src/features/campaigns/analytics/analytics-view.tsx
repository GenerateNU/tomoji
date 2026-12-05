"use client";

import type { Id } from "@convex/_generated/dataModel";
import { Tabs, TabsContent, TabsList, TabsTrigger, TabsCount } from "@/components/ui/tabs";
import { useNow } from "@/hooks/use-now";
import { SpendTab } from "./spend-tab";
import { PerformanceTab } from "./performance-tab";
import { PostsTab } from "./posts-tab";
import { AnalyticsPartial } from "./analytics-shared";
import { AnalyticsFreshness } from "./analytics-freshness";
import type { AnalyticsOverview } from "./api-types";

export function AnalyticsView({
  campaignId,
  overview,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
}) {
  const now = useNow();
  return (
    <section
      className="min-w-0 flex-1 bg-gray-0 px-4 py-8 sm:px-8 lg:p-16"
      aria-labelledby="analytics-heading"
    >
      <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 id="analytics-heading" className="text-heading-lg leading-[normal] text-gray-950">
            Analytics
          </h1>
          <AnalyticsFreshness
            updatedAt={overview.updatedAt}
            postCount={overview.postCount}
            trackingStopped={overview.trackingStopped}
            trackingEndsAt={overview.trackingEndsAt}
            now={now}
          />
        </div>
      </header>
      {overview.isPartial && <AnalyticsPartial />}
      <Tabs defaultValue="spend" className="gap-8">
        <TabsList aria-label="Campaign analytics">
          <TabsTrigger value="spend">Spend</TabsTrigger>
          <TabsTrigger value="performance">Performance</TabsTrigger>
          <TabsTrigger value="posts">
            Posts <TabsCount>{overview.postCount}</TabsCount>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="spend">
          <SpendTab campaignId={campaignId} overview={overview} now={now} />
        </TabsContent>
        <TabsContent value="performance">
          <PerformanceTab campaignId={campaignId} overview={overview} now={now} />
        </TabsContent>
        <TabsContent value="posts">
          <PostsTab campaignId={campaignId} overview={overview} now={now} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
