import { createRoot } from "react-dom/client";
import { AppSidebar, companyNavItems } from "@/components/app-sidebar";
import { CompanyAnalytics } from "@/features/company-analytics/company-analytics";
import { fixture } from "./company-analytics-convex";

declare global {
  interface Window {
    companyAnalyticsFixture: typeof fixture;
  }
}
window.companyAnalyticsFixture = fixture;

createRoot(document.getElementById("root")!).render(
  <div className="flex min-h-screen bg-gray-0">
    <div className="hidden shrink-0 md:block">
      <AppSidebar items={companyNavItems} activeId="analytics" showToggle={false} />
    </div>
    <main className="min-w-0 flex-1">
      <CompanyAnalytics />
    </main>
  </div>,
);
