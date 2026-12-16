"use client";

import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { spendRange } from "./data";
import { SpendContent } from "./spend-content";
import type { AnalyticsOverview } from "./api-types";

export { SpendContent } from "./spend-content";

export function SpendTab({
  campaignId,
  overview,
  now,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
  now: number;
}) {
  const [weeks, setWeeks] = useState("6");
  const history = useQuery(api.campaignAnalytics.spendHistory, {
    campaignId,
    ...spendRange(now, Number(weeks)),
  });
  return (
    <SpendContent overview={overview} history={history} weeks={weeks} onWeeksChange={setWeeks} />
  );
}
