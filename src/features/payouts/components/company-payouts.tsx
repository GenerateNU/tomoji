"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Banner } from "@/components/banner";
import { AnimatedNumber } from "@/components/animated-number";
import { StatTile } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DisputeDetailModal } from "@/features/disputes/components/dispute-detail-modal";
import { describePaymentIssue } from "../lib/payout-issues";
import { usePaymentCard } from "../hooks/use-payment-card";
import { formatAmounts, formatCurrency, type CompanyPayout } from "../lib/payout-format";
import { BANNER_HEIGHT, PaymentCardBanner } from "./payment-card-banner";
import { PaymentReceiptModal } from "./payment-receipt-modal";
import { HeldPayouts, isHeld, PayoutsTable, usePayoutRows, type PayoutTab } from "./payouts-table";
import { OpenDisputeDialog } from "./open-dispute-dialog";
import { MAX_PAY_ALL, ReleasePaymentModal } from "./release-payment-modal";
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
  const [tab, setTab] = usePageTab();
  const payment = usePaymentCard("/payouts");
  const totals = useQuery(api.payouts.companyTotals, {});
  const pending = usePayoutRows("pending");
  const approved = usePayoutRows("approved");
  const [reviewing, setReviewing] = useState<CompanyPayout | null>(null);
  const [receiptOf, setReceipt] = useState<CompanyPayout | null>(null);
  const [releasing, setReleasing] = useState<CompanyPayout[] | null>(null);
  // Pay all waits for unloaded pages, so its batch isn't limited to the rows shown.
  const [collecting, setCollecting] = useState(false);
  const [disputing, setDisputing] = useState<CompanyPayout | null>(null);
  const [viewingDispute, setViewingDispute] = useState<Id<"disputes"> | null>(null);

  // Approved but the card was declined. An expired card has its own banner, and a
  // dispute hold isn't a failure; it's on Held payments.
  const declined = approved.results.filter(
    (payout) =>
      payout.paymentStatus === "needsAttention" &&
      !isHeld(payout) &&
      describePaymentIssue(payout.paymentIssue)?.canRetry === true,
  );
  // A declined card would only decline again, so paying waits for a new card
  // (or a retry that goes through). The server refuses without a usable card.
  const payBlocked =
    payment.status !== "ready"
      ? "Add a payment card first"
      : declined.length > 0
        ? "Your card was declined. Use a different card first."
        : null;
  const payable = pending.results.filter((payout) => payout.review.canApprove);
  const morePending = pending.status === "CanLoadMore" || pending.status === "LoadingMore";
  // The receipt follows the live row, so a charge that fails or lands after it
  // opened shows up without reopening it; the snapshot covers rows not loaded.
  const receipt =
    receiptOf &&
    ([...approved.results, ...pending.results].find((p) => p._id === receiptOf._id) ?? receiptOf);

  // Pay all loads pending pages until a full batch is in hand or there are no
  // more, then opens the confirmation.
  const { status: pendingStatus, loadMore: loadMorePending } = pending;
  const needMore = collecting && pendingStatus === "CanLoadMore" && payable.length < MAX_PAY_ALL;
  useEffect(() => {
    if (needMore) loadMorePending(MAX_PAY_ALL);
  }, [needMore, loadMorePending]);
  if (collecting && !needMore && pendingStatus !== "LoadingMore") {
    setCollecting(false);
    setReleasing(payable);
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-heading-lg font-medium text-gray-950">Pay out</h1>
        <Button
          disabled={!isAdmin || payBlocked !== null || payable.length === 0 || collecting}
          aria-busy={collecting || undefined}
          title={!isAdmin ? "Only a company admin can pay creators" : (payBlocked ?? undefined)}
          onClick={() => setCollecting(true)}
        >
          Pay all
        </Button>
      </div>

      <PaymentCardBanner payment={payment} isAdmin={isAdmin} />
      {declined.length > 0 && (
        <Banner
          tone="error"
          // As tall with or without Review, so it doesn't jump between tabs.
          className={BANNER_HEIGHT}
          actionLabel={tab === "approved" ? undefined : "Review"}
          onAction={() => setTab("approved")}
        >
          Your card was declined for{" "}
          {declined.length === 1 ? "1 payment." : `${declined.length} payments.`}{" "}
          {tab === "approved"
            ? "Open the receipt below to use a different card or try again."
            : "Review it in Past payments."}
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

      <Tabs value={tab} onValueChange={(value) => setTab(value as PageTab)} className="gap-8">
        <TabsList>
          <TabsTrigger value="pending">Unpaid</TabsTrigger>
          <TabsTrigger value="approved">Past payments</TabsTrigger>
          <TabsTrigger value="held">Held payments</TabsTrigger>
        </TabsList>
        <TabsContent value="pending">
          <PayoutsTable
            tab="pending"
            rows={pending}
            payBlocked={payBlocked}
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
          <PayoutsTable tab="approved" rows={approved} onOpen={setReceipt} />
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
      <PaymentReceiptModal
        payout={receipt}
        isAdmin={isAdmin}
        card={payment}
        onClose={() => setReceipt(null)}
      />
      <ReleasePaymentModal
        open={releasing !== null}
        payouts={releasing ?? []}
        hasMore={morePending}
        onOpenChange={(open) => !open && setReleasing(null)}
        onReleased={(payout) => {
          setReleasing(null);
          setReceipt(payout);
        }}
      />
    </div>
  );
}

type PageTab = PayoutTab | "held";

// The tab's name in the address bar, so a refresh or a shared link opens it.
const TAB_PARAMS: Record<PageTab, string> = {
  pending: "unpaid",
  approved: "past",
  held: "held",
};

/**
 * The open tab, kept in `?tab=` (Unpaid has none). The address is replaced,
 * not pushed, so switching tabs doesn't fill the back button's history.
 */
function usePageTab(): [PageTab, (tab: PageTab) => void] {
  const param = useSearchParams().get("tab");
  const [tab, setTab] = useState<PageTab>(
    () =>
      (Object.keys(TAB_PARAMS) as PageTab[]).find((key) => TAB_PARAMS[key] === param) ?? "pending",
  );
  function change(next: PageTab) {
    setTab(next);
    const params = new URLSearchParams(window.location.search);
    if (next === "pending") params.delete("tab");
    else params.set("tab", TAB_PARAMS[next]);
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }
  return [tab, change];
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
