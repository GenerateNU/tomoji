import { createRoot } from "react-dom/client";
import { AppSidebar, companyNavItems } from "@/components/app-sidebar";
import { AnalyticsView } from "@/features/campaigns/analytics/analytics-view";
import { CampaignAnalytics } from "@/features/campaigns/analytics/campaign-analytics";
import { emptyAnalytics } from "@/features/campaigns/analytics/sample-data";
import { fixture } from "./campaign-analytics-convex";

declare global {
  interface Window {
    campaignAnalyticsFixture: typeof fixture;
  }
}
window.campaignAnalyticsFixture = fixture;

const directData = fixture.mode === "empty" ? emptyAnalytics : null;

createRoot(document.getElementById("root")!).render(
  <main className="flex min-h-screen bg-gray-0">
    {/* Presentational rail only; account and campaign services are fixture responses. */}
    <div className="hidden shrink-0 md:block">
      <AppSidebar items={companyNavItems} activeId="campaigns" collapsed showToggle={false} />
    </div>
    <div className="min-w-0 flex-1">
      {directData ? (
        <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-10 lg:px-16">
          <AnalyticsView data={directData} />
        </div>
      ) : (
        <CampaignAnalytics campaignId="campaign1" />
      )}
    </div>
  </main>,
);
