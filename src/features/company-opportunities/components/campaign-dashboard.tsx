"use client";

import { CampaignWorkspace } from "@/features/campaigns/components/campaign-workspace";
import { CampaignOpportunities } from "./campaign-opportunities";

export function CampaignDashboard({ campaignId }: { campaignId: string }) {
  return (
    <CampaignWorkspace campaignId={campaignId} section="opportunities">
      {(campaign) => (
        <CampaignOpportunities campaignId={campaign._id} canCreate={campaign.status !== "closed"} />
      )}
    </CampaignWorkspace>
  );
}
