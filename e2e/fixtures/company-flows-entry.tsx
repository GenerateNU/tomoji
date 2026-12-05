import { createRoot } from "react-dom/client";
import { CompanyCampaigns } from "@/features/campaigns/components/company-campaigns";

const screens = {
  campaigns: () => <CompanyCampaigns />,
  // Open with `&create=campaign` to show the create modal.
  "create-campaign": () => <CompanyCampaigns />,
};

const name = (new URLSearchParams(location.search).get("screen") ??
  "campaigns") as keyof typeof screens;
createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-gray-25">{(screens[name] ?? screens.campaigns)()}</main>,
);
