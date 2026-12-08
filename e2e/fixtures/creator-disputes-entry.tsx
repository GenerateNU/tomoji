import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { CreatorDisputes } from "@/features/disputes/components/creator-disputes";
import { fixture } from "./creator-disputes-convex";

declare global {
  interface Window {
    disputesFixture: typeof fixture;
  }
}
window.disputesFixture = fixture;
createRoot(document.getElementById("root")!).render(
  <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
    <CreatorDisputes />
    <Toaster />
  </div>,
);
