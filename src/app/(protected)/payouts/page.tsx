import type { Metadata } from "next";
import { PayoutsView } from "@/features/payouts/components/payouts-view";

export const metadata: Metadata = { title: "Payout · Tomoji" };

export default function PayoutsPage() {
  return (
    <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
      <PayoutsView />
    </div>
  );
}
