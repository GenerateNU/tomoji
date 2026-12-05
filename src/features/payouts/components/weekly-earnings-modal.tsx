"use client";

import { Modal } from "@/components/modal";
import { formatCurrency, type CompanyPayout } from "../lib/payout-format";
import { CreatorHeading, DetailList, DetailRow, useCreatorName } from "./payout-details";

/**
 * Figma "Weekly Earnings", opened from the row menu's View earnings: one
 * creator's earnings for the week, split into what views earned (CPM) and the
 * fixed fee (Bonus). Read-only; paying and disputing are separate row actions.
 */
export function WeeklyEarningsModal({
  payout,
  onClose,
}: {
  payout: CompanyPayout | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={payout !== null}
      onOpenChange={(open) => !open && onClose()}
      title="Weekly Earnings"
      titleSize="lg"
      className="sm:max-w-[38rem]"
    >
      {payout && <EarningsBody key={payout._id} payout={payout} />}
    </Modal>
  );
}

function EarningsBody({ payout }: { payout: CompanyPayout }) {
  const name = useCreatorName(payout.creatorId);
  const money = (cents: number) => formatCurrency(cents, payout.currency);

  return (
    <div className="flex flex-col gap-6">
      <p className="text-body-sm text-gray-500">Review weekly earnings per creator</p>
      <CreatorHeading name={name} />
      <DetailList>
        <DetailRow label="Campaign">{payout.campaignTitle ?? "Deleted campaign"}</DetailRow>
        <DetailRow label="Assignment ID" mono>
          {payout.assignmentId}
        </DetailRow>
        {payout.earnings ? (
          <>
            <DetailRow label="CPM">{money(payout.earnings.variableCents)}</DetailRow>
            <DetailRow label="Bonus">{money(payout.earnings.fixedCents)}</DetailRow>
          </>
        ) : null}
        <DetailRow label="Total Amount">{money(payout.amount)}</DetailRow>
      </DetailList>
      {payout.review.hasOpenDispute && (
        <p className="text-body-sm text-gray-500">
          This payment is on hold while a dispute on the assignment is open.
        </p>
      )}
    </div>
  );
}
