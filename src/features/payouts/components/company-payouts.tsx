"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { Banner } from "@/components/banner";
import { AnimatedNumber } from "@/components/animated-number";
import { StatTile } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DisputeDetailModal } from "@/features/disputes/components/dispute-detail-modal";
import { usePaymentCard } from "../hooks/use-payment-card";
import { formatAmounts, formatCurrency, type CompanyPayout } from "../lib/payout-format";
import { PaymentCardBanner } from "./payment-card-banner";
import { PaymentReceiptModal } from "./payment-receipt-modal";
import { HeldPayouts, isHeld, PayoutsTable, usePayoutRows, type PayoutTab } from "./payouts-table";
import { OpenDisputeDialog } from "./open-dispute-dialog";
import { ReleasePaymentModal } from "./release-payment-modal";
import { WeeklyEarningsModal } from "./weekly-earnings-modal";
import { DelayedLoading } from "./delayed-loading";

/**
 * The company Pay out page: totals, earnings waiting for approval (Unpaid),
 * what's already been approved (Past payments), and those held by an open
 * dispute (Held payments). Approving, one row's Pay or
 * Pay all, is what pays a creator; both confirm first. It needs a usable card,
 * and only admins can do it.
 */
export function CompanyPayouts({ isAdmin }: { isAdmin: boolean }) {
  const [tab, setTab] = useState<PayoutTab | "held">("pending");
  const payment = usePaymentCard("/payouts");
  const totals = useQuery(api.payouts.companyTotals, {});
  const pending = usePayoutRows("pending");
  const approved = usePayoutRows("approved");
  const [reviewing, setReviewing] = useState<CompanyPayout | null>(null);
  const [receipt, setReceipt] = useState<CompanyPayout | null>(null);
  const [releasing, setReleasing] = useState<CompanyPayout[] | null>(null);
  const [disputing, setDisputing] = useState<CompanyPayout | null>(null);
  const [viewingDispute, setViewingDispute] = useState<Id<"disputes"> | null>(null);

  const canPay = payment.status === "ready";
  const payable = pending.results.filter((payout) => payout.review.canApprove);
  // Approved but stuck: declined, no card, or the creator's Stripe isn't ready. A
  // dispute hold isn't a failure; it's on Held payments.
  const failed = approved.results.filter(
    (payout) => payout.paymentStatus === "needsAttention" && !isHeld(payout),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-heading-lg font-medium text-gray-950">Pay out</h1>
        <Button
          disabled={!isAdmin || !canPay || payable.length === 0}
          title={
            !isAdmin
              ? "Only a company admin can pay creators"
              : canPay
                ? undefined
                : "Add a payment card first"
          }
          onClick={() => setReleasing(payable)}
        >
          Pay all
        </Button>
      </div>

      <PaymentCardBanner payment={payment} isAdmin={isAdmin} />
      {failed.length > 0 && (
        <Banner
          tone="error"
          actionLabel={tab === "approved" ? undefined : "Review"}
          onAction={() => setTab("approved")}
        >
          {failed.length === 1
            ? "1 payment didn't go through."
            : `${failed.length} payments didn't go through.`}{" "}
          Open it in Past payments to see why.
        </Banner>
      )}

      <div className="grid gap-4 sm:max-w-[40rem] sm:grid-cols-2">
        {totals === undefined ? (
          // A tile-sized placeholder: the tile sets its value in a <p>, which
          // can't hold the skeleton's <div>.
          <>
            <DelayedLoading>
              <Skeleton className="h-[6.5rem] rounded" />
            </DelayedLoading>
            <DelayedLoading>
              <Skeleton className="h-[6.5rem] rounded" />
            </DelayedLoading>
            <span className="sr-only" role="status">
              Loading totals…
            </span>
          </>
        ) : (
          <>
            {/* Totals count to new values, e.g. when Stripe confirms a payment. */}
            <StatTile label="Total paid out" value={<AnimatedTotal amounts={totals.paidOut} />} />
            <StatTile label="Total owed" value={<AnimatedTotal amounts={totals.owed} />} />
          </>
        )}
      </div>
      {totals?.isPartial && (
        <p className="-mt-6 text-body-sm text-gray-500">
          Totals include your most recent payments only.
        </p>
      )}

      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as PayoutTab | "held")}
        className="gap-8"
      >
        <TabsList>
          <TabsTrigger value="pending">Unpaid</TabsTrigger>
          <TabsTrigger value="approved">Past payments</TabsTrigger>
          <TabsTrigger value="held">Held payments</TabsTrigger>
        </TabsList>
        <TabsContent value="pending">
          <PayoutsTable
            tab="pending"
            rows={pending}
            canPay={canPay}
            onOpen={setReviewing}
            onPay={(payout) => setReleasing([payout])}
            onDispute={setDisputing}
          />
        </TabsContent>
        <TabsContent value="held">
          <HeldPayouts
            pending={pending}
            approved={approved}
            onReview={setReviewing}
            onReceipt={setReceipt}
            onViewDispute={setViewingDispute}
          />
        </TabsContent>
        <TabsContent value="approved">
          <PayoutsTable tab="approved" rows={approved} canPay={canPay} onOpen={setReceipt} />
        </TabsContent>
      </Tabs>

      <WeeklyEarningsModal payout={reviewing} onClose={() => setReviewing(null)} />
      <OpenDisputeDialog
        payout={disputing}
        onCancel={() => setDisputing(null)}
        onOpened={({ disputeId, creatorName }) => {
          // The disputed earnings are held now; show them there.
          setDisputing(null);
          setTab("held");
          // As on the Disputes page: confirm, with a way to open it.
          toast.success(
            <>
              Dispute for <span className="font-medium">{creatorName}</span> was successfully
              submitted
            </>,
            { action: { label: "View", onClick: () => setViewingDispute(disputeId) } },
          );
        }}
      />
      <DisputeDetailModal
        disputeId={viewingDispute}
        viewer="company"
        onClose={() => setViewingDispute(null)}
      />
      <PaymentReceiptModal payout={receipt} isAdmin={isAdmin} onClose={() => setReceipt(null)} />
      <ReleasePaymentModal
        open={releasing !== null}
        payouts={releasing ?? []}
        onOpenChange={(open) => !open && setReleasing(null)}
        onReleased={(payout) => {
          setReleasing(null);
          setReceipt(payout);
        }}
      />
    </div>
  );
}

/**
 * A total that counts to its new value. Totals in more than one currency
 * can't count as one number, so they show as text.
 */
function AnimatedTotal({ amounts }: { amounts: Parameters<typeof formatAmounts>[0] }) {
  if (amounts.length > 1) return <>{formatAmounts(amounts)}</>;
  const { amount, currency } = amounts[0] ?? { amount: 0, currency: "usd" };
  return (
    <AnimatedNumber
      value={amount}
      format={(cents) => formatCurrency(Math.round(cents), currency)}
      aria-label={formatCurrency(amount, currency)}
    />
  );
}
