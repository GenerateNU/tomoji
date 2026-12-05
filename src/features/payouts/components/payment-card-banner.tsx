"use client";

import { Banner } from "@/components/banner";
import type { usePaymentCard } from "../hooks/use-payment-card";

type PaymentCard = ReturnType<typeof usePaymentCard>;

/**
 * What the company needs before it can pay creators. Companies don't have a
 * Stripe account of their own: an admin saves a card on Stripe's card page, and
 * approved payouts are charged to it. Members see what's missing but can't add
 * the card. Card details are never shown, and once a usable card is saved
 * there's nothing to say.
 */
export function PaymentCardBanner({
  payment,
  isAdmin,
}: {
  payment: PaymentCard;
  isAdmin: boolean;
}) {
  const { status, addCard, pending, error, returned } = payment;
  if (status === undefined || status === "ready") return null;

  // Stripe sends the admin back before its webhook saves the card.
  if (returned && status === "missing") {
    return <Banner tone="neutral">Saving your card with Stripe. This takes a few seconds.</Banner>;
  }

  const message =
    status === "expired"
      ? "Your payment card has expired. Replace it to release payments to creators."
      : "No payment card added. Add one to release payments to creators.";

  return (
    <div className="flex flex-col gap-2">
      <Banner
        tone="error"
        actionLabel={
          isAdmin
            ? pending
              ? "Opening Stripe…"
              : status === "expired"
                ? "Replace card"
                : "Add card"
            : undefined
        }
        onAction={pending ? undefined : () => void addCard()}
      >
        {message}
        {!isAdmin && " Ask a company admin to add one."}
      </Banner>
      {error && (
        <p role="alert" className="text-body-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
