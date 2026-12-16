"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { Skeleton } from "@/components/ui/skeleton";
import { RequireAccount } from "@/features/users/components/require-account";
import { EarningsOverview } from "./earnings-overview";
import { PayoutHistory } from "./payout-history";
import { StripeSetupBanner } from "./stripe-setup-banner";

/** The creator's earnings: Stripe setup if unfinished, totals, top posts, and payout history. */
export function EarningsView() {
  return (
    <div className="flex flex-col gap-10">
      {/* Outside the account check, so the title doesn't jump when the account loads. */}
      <h1 className="text-heading-lg font-medium text-gray-950">Earnings</h1>
      <RequireAccount
        role="creator"
        next="/earnings"
        wrongRole="This page shows a creator's own earnings."
        fallback={<EarningsLoading />}
      >
        <EarningsBody />
      </RequireAccount>
    </div>
  );
}

/** Waits for the Stripe status so a late setup banner doesn't push the totals down. */
function EarningsBody() {
  const stripe = useQuery(api.stripeAccounts.me);
  if (stripe === undefined) return <EarningsLoading />;
  return (
    <div className="flex flex-col gap-10">
      <StripeSetupBanner />
      <div className="flex flex-col gap-12">
        <EarningsOverview />
        <hr className="border-gray-100" />
        <PayoutHistory />
      </div>
    </div>
  );
}

function EarningsLoading() {
  return (
    <div role="status" aria-label="Loading your earnings">
      <Skeleton className="h-52 w-full" />
    </div>
  );
}
