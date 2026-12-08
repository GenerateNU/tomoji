"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CampaignWorkspace } from "../components/campaign-workspace";
import { AnalyticsView } from "./analytics-view";
import { AnalyticsLoading } from "./analytics-shared";

function CampaignAnalyticsContent({ campaignId }: { campaignId: Id<"campaigns"> }) {
  const overview = useQuery(api.campaignAnalytics.overview, { campaignId });
  if (overview === undefined) return <AnalyticsLoading label="Loading analytics" />;
  return <AnalyticsView campaignId={campaignId} overview={overview} />;
}

export function CampaignAnalytics({ campaignId }: { campaignId: string }) {
  return (
    <CampaignWorkspace campaignId={campaignId} section="analytics">
      {(campaign) => <CampaignAnalyticsContent campaignId={campaign._id} />}
    </CampaignWorkspace>
  );
}
