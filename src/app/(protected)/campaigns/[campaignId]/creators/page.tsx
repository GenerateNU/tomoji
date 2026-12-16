import type { Metadata } from "next";
import { CampaignCreatorsPage } from "@/features/campaigns/components/campaign-creators";

export const metadata: Metadata = { title: "Creators · Tomoji" };

/** The creators working on one campaign, with their posts and earnings. */
export default async function CreatorsPage({
  params,
}: {
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  return <CampaignCreatorsPage campaignId={campaignId} />;
}
