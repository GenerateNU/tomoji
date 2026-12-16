"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { analyticsRange } from "./data";
import { PerformanceContent } from "./performance-content";
import type { AnalyticsOverview } from "./api-types";

export { PerformanceContent } from "./performance-content";

export function PerformanceTab({
  campaignId,
  overview,
  now,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
  now: number;
}) {
  const history = useQuery(api.campaignAnalytics.performanceHistory, {
    campaignId,
    ...analyticsRange(now, 42),
  });
  return <PerformanceContent overview={overview} history={history} />;
}
