import { createRoot } from "react-dom/client";
import {
  CampaignOpportunitiesSection,
  CampaignWorkspace,
} from "@/features/company-opportunities/components/campaign-dashboard";
import { CreateOpportunityFlow } from "@/features/company-opportunities/components/create-opportunity-flow";

const screens = {
  campaign: () => (
    <CampaignWorkspace campaignId="campaign1">
      <CampaignOpportunitiesSection campaignId="campaign1" />
    </CampaignWorkspace>
  ),
  "create-opportunity": () => <CreateOpportunityFlow campaignId="campaign1" />,
};

const name = (new URLSearchParams(location.search).get("screen") ??
  "campaign") as keyof typeof screens;
createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-gray-0">{(screens[name] ?? screens.campaign)()}</main>,
);
