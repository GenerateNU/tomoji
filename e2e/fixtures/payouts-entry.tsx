import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { CompanyPayouts } from "@/features/payouts/components/company-payouts";
import { fixture } from "./payouts-convex";

declare global {
  interface Window {
    payoutsFixture: typeof fixture;
  }
}
window.payoutsFixture = fixture;
createRoot(document.getElementById("root")!).render(
  <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
    <CompanyPayouts isAdmin={fixture.scenario !== "member"} />
    <Toaster />
  </div>,
);
