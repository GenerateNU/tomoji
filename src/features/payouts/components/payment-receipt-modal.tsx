"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import {
  formatCurrency,
  formatLongDate,
  paymentStatusLabel,
  type CompanyPayout,
} from "../lib/payout-format";
import { describePaymentIssue } from "../lib/payout-issues";
import { CreatorHeading, DetailList, DetailRow, useCreatorName } from "./payout-details";

/**
 * Figma "Payment Receipt" for an approved payout. Date Paid is when the money
 * reached the creator's Stripe balance; until then it says where it is. A
 * payment that didn't go through says why and what happens next, and an admin
 * can ask for another try after a declined card.
 */
export function PaymentReceiptModal({
  payout,
  isAdmin,
  onClose,
}: {
  payout: CompanyPayout | null;
  isAdmin: boolean;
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
        <ReceiptBody key={payout._id} payout={payout} isAdmin={isAdmin} onClose={onClose} />
      )}
    </Modal>
  );
}

function ReceiptBody({
  payout,
  isAdmin,
  onClose,
}: {
  payout: CompanyPayout;
  isAdmin: boolean;
  onClose: () => void;
}) {
  const name = useCreatorName(payout.creatorId);
  const retry = useMutation(api.payments.retry);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const issue =
    payout.paymentStatus === "needsAttention" ? describePaymentIssue(payout.paymentIssue) : null;

  async function onRetry() {
    setRetrying(true);
    setError(null);
    try {
      await retry({ payoutId: payout._id });
      toast.success("Trying the charge again. It should go through within a minute.");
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
      <CreatorHeading name={name} />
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
        <div className="flex flex-col gap-3">
          <p role="alert" className="text-body-sm text-red-700">
            This payment didn&apos;t go through. {issue.message}
          </p>
          {error && <p className="text-body-sm text-red-700">{error}</p>}
          {isAdmin && issue.canRetry && (
            <Button
              variant="secondary-subtle"
              className="self-start"
              disabled={retrying}
              onClick={() => void onRetry()}
            >
              {retrying ? (
                <Spinner size={16} label="Retrying" className="text-current" />
              ) : (
                "Try again"
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
