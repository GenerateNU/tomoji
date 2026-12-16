"use client";

import { api } from "@convex/_generated/api";
import { RiErrorWarningLine } from "@remixicon/react";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import { iconProps } from "@/lib/icons";
import { errorMessage } from "@/lib/errors";
import {
  formatCurrency,
  formatLongDate,
  paymentStatusLabel,
  type CompanyPayout,
} from "../lib/payout-format";
import { describePaymentIssue } from "../lib/payout-issues";
import { CreatorHeading, DetailList, DetailRow } from "./payout-details";

/**
 * Figma "Payment Receipt" for an approved payout. Date Paid is when the money
 * reached the creator's Stripe balance; until then it says where it is. A
 * payment that didn't go through says why and what happens next, and an admin
 * can ask for another try after a declined card.
 */
export function PaymentReceiptModal({
  payout,
  isAdmin,
  card,
  onClose,
}: {
  payout: CompanyPayout | null;
  isAdmin: boolean;
  /** Sends an admin to Stripe to save a different card (`usePaymentCard`). */
  card: ReplaceCard;
  onClose: () => void;
}) {
  return (
    <Modal
      open={payout !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Payment Receipt"
      titleSize="lg"
      className="sm:max-w-[38rem]"
    >
      {payout && (
        <ReceiptBody
          key={payout._id}
          payout={payout}
          isAdmin={isAdmin}
          card={card}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

type ReplaceCard = { addCard: () => Promise<void>; pending: boolean; error: string | null };

function ReceiptBody({
  payout,
  isAdmin,
  card,
  onClose,
}: {
  payout: CompanyPayout;
  isAdmin: boolean;
  card: ReplaceCard;
  onClose: () => void;
}) {
  const retry = useMutation(api.payments.retry);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A dispute hold isn't a failed payment: it's on Held payments and Date Paid
  // already says so, so it gets no alert.
  const issue =
    payout.paymentStatus === "needsAttention" && payout.paymentIssue !== "payout_disputed"
      ? describePaymentIssue(payout.paymentIssue)
      : null;

  async function onRetry() {
    setRetrying(true);
    setError(null);
    try {
      await retry({ payoutId: payout._id });
      toast.success("Trying the charge again. It should go through within 15 minutes.");
      onClose();
    } catch (caught) {
      setRetrying(false);
      setError(errorMessage(caught, { forbidden: "Only a company admin can retry a payment." }));
    }
  }
  const money = (cents: number) => formatCurrency(cents, payout.currency);
  const paidAt =
    payout.paymentStatus === "transferred" && payout.transferredAt !== undefined
      ? formatLongDate(payout.transferredAt)
      : paymentStatusLabel(payout);

  return (
    <div className="flex flex-col gap-6">
      <p className="text-body-sm text-gray-500">Review payment receipt</p>
      <CreatorHeading creatorId={payout.creatorId} />
      <DetailList>
        <DetailRow label="Campaign">{payout.campaignTitle ?? "Deleted campaign"}</DetailRow>
        <DetailRow label="Amount Paid">
          {money(payout.earnings ? payout.earnings.variableCents : payout.amount)}
        </DetailRow>
        <DetailRow label="Date Paid">{paidAt}</DetailRow>
        <DetailRow label="Bonus">{money(payout.earnings?.fixedCents ?? 0)}</DetailRow>
        <DetailRow label="Total Amount">{money(payout.amount)}</DetailRow>
      </DetailList>
      {issue && (
        <>
          <div role="alert" className="flex gap-3 rounded bg-red-50 p-4">
            <RiErrorWarningLine {...iconProps} className="mt-0.5 shrink-0 text-red-700" />
            <div className="flex flex-col gap-1">
              <p className="text-body font-medium text-gray-950">{issue.label}</p>
              <p className="text-body-sm text-gray-700">{issue.message}</p>
              {(error ?? card.error) && (
                <p className="text-body-sm text-red-700">{error ?? card.error}</p>
              )}
            </div>
          </div>
          {/* A declined card can be retried once the bank allows it, or
              replaced; saving a new card charges again by itself. */}
          {isAdmin && issue.canRetry && (
            <div className="flex flex-wrap justify-end gap-2.5">
              <Button
                variant="secondary-subtle"
                disabled={retrying || card.pending}
                onClick={() => void onRetry()}
              >
                {retrying ? "Trying again…" : "Try again"}
              </Button>
              <Button disabled={retrying || card.pending} onClick={() => void card.addCard()}>
                {card.pending ? "Opening Stripe…" : "Use a different card"}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
