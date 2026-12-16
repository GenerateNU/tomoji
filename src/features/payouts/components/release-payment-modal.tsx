"use client";

import { api } from "@convex/_generated/api";
import { RiUserLine, RiWalletLine } from "@remixicon/react";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { StatTile } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { CreatorCell } from "@/features/company-opportunities/modal/creator-cell";
import { approvalErrorMessage } from "../lib/payout-errors";
import { ProcessingState, withMinimumProcessing } from "./processing-state";
import { formatAmounts, formatCurrency, type CompanyPayout } from "../lib/payout-format";

/** The backend approves at most this many at once. */
export const MAX_PAY_ALL = 50;

/**
 * Figma "Release payment?": the confirmation before paying, for one row's Pay
 * or for Pay all, listing the payouts that will be approved. While it works it
 * shows the processing state. Paying one creator ends on its receipt
 * (`onReleased`); Pay all closes with a "N payments released" toast. Disputed payouts are already
 * left out; any the server still skips (approved elsewhere, or a dispute opened
 * meanwhile) are reported.
 */
export function ReleasePaymentModal({
  open,
  payouts,
  hasMore = false,
  onOpenChange,
  onReleased,
}: {
  open: boolean;
  payouts: CompanyPayout[];
  /** More payable earnings exist than `payouts` holds (not loaded yet). */
  hasMore?: boolean;
  onOpenChange: (open: boolean) => void;
  /** Paying one creator: show its receipt. */
  onReleased: (payout: CompanyPayout) => void;
}) {
  const approveMany = useMutation(api.payouts.approveMany);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const batch = payouts.slice(0, MAX_PAY_ALL);
  const totals = sumByCurrency(batch);
  const people = new Set(batch.map((p) => p.creatorId)).size;
  const total = formatAmounts(totals);

  async function onRelease() {
    setBusy(true);
    setError(null);
    try {
      const { approved, skipped } = await withMinimumProcessing(
        approveMany({ payoutIds: batch.map((p) => p._id) }),
      );
      setBusy(false);
      const [only] = batch;
      if (batch.length === 1 && approved.includes(only._id)) {
        onReleased(only);
        return;
      }
      const paid = batch.filter((payout) => approved.includes(payout._id));
      const paidTotal = formatAmounts(sumByCurrency(paid));
      onOpenChange(false);
      toast.success(
        <>
          {paid.length} {paid.length === 1 ? "payment" : "payments"} released,{" "}
          <span className="font-medium text-gray-950">{paidTotal}</span> in total.
          {skipped.length > 0 &&
            ` ${skipped.length} couldn't be paid: they're on hold or already approved.`}
        </>,
      );
    } catch (caught) {
      setBusy(false);
      setError(approvalErrorMessage(caught));
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={busy ? <span className="sr-only">Releasing payment</span> : "Release payment?"}
      titleSize="lg"
      className="sm:max-w-[38rem]"
    >
      {busy ? (
        <ProcessingState label="Releasing payment" />
      ) : (
        <div className="flex flex-col gap-6">
          <p className="text-body-sm text-gray-500">
            {people} {people === 1 ? "creator" : "creators"} will be paid {total}.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <StatTile icon={<RiUserLine />} label="Recipients" value={people} />
            <StatTile icon={<RiWalletLine />} label="Total amount" value={total} />
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-body-lg font-medium text-gray-950">Creators</h3>
            <ul className="flex flex-col divide-y divide-gray-100">
              {batch.map((payout) => (
                <li key={payout._id} className="flex items-center justify-between gap-4 py-3">
                  <CreatorCell
                    creatorId={payout.creatorId}
                    secondary={payout.campaignTitle ?? "Deleted campaign"}
                  />
                  <span className="text-body text-gray-950">
                    {formatCurrency(payout.amount, payout.currency)}
                  </span>
                </li>
              ))}
            </ul>
            {(payouts.length > MAX_PAY_ALL || hasMore) && (
              <p className="text-body-sm text-gray-500">
                Paying the first {batch.length}. Pay all again for the rest.
              </p>
            )}
          </div>
          {error && (
            <p role="alert" className="text-body-sm text-red-700">
              {error}
            </p>
          )}
          <Button className="self-end" onClick={() => void onRelease()}>
            Release payment
          </Button>
        </div>
      )}
    </Modal>
  );
}

function sumByCurrency(payouts: CompanyPayout[]) {
  const totals = new Map<string, number>();
  for (const p of payouts) totals.set(p.currency, (totals.get(p.currency) ?? 0) + p.amount);
  return [...totals].map(([currency, amount]) => ({ currency, amount }));
}
