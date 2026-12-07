import type { Metadata } from "next";
import { CampaignAnalytics } from "@/features/campaigns/analytics/campaign-analytics";

export const metadata: Metadata = { title: "Campaign analytics · Tomoji" };

export default async function AnalyticsPage({
  params,
}: {
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  return <CampaignAnalytics campaignId={campaignId} />;
}
