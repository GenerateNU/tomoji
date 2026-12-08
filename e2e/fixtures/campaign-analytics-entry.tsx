import { createRoot } from "react-dom/client";
import { AppSidebar, companyNavItems } from "@/components/app-sidebar";
import { Toaster } from "@/components/ui/sonner";
import { CampaignAnalytics } from "@/features/campaigns/analytics/campaign-analytics";
import { fixture } from "./campaign-analytics-convex";

declare global {
  interface Window {
    campaignAnalyticsFixture: typeof fixture;
  }
}
window.campaignAnalyticsFixture = fixture;

createRoot(document.getElementById("root")!).render(
  <main className="flex min-h-screen bg-gray-0">
    {/* Presentational rail only; account and campaign services are fixture responses. */}
    <div className="hidden shrink-0 md:block">
      <AppSidebar items={companyNavItems} activeId="campaigns" collapsed showToggle={false} />
    </div>
    <div className="min-w-0 flex-1">
      <CampaignAnalytics campaignId="campaign1" />
    </div>
    <Toaster />
  </main>,
);
