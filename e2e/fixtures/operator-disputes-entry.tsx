import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { OperatorDisputes } from "@/features/operator/components/operator-disputes";
import { fixture } from "./operator-disputes-convex";

declare global {
  interface Window {
    operatorDisputesFixture: typeof fixture;
  }
}
window.operatorDisputesFixture = fixture;
createRoot(document.getElementById("root")!).render(
  <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
    <OperatorDisputes />
    <Toaster />
  </div>,
);
