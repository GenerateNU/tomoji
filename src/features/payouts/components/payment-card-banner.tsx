"use client";

import { Banner } from "@/components/banner";
import type { usePaymentCard } from "../hooks/use-payment-card";

type PaymentCard = ReturnType<typeof usePaymentCard>;

/**
 * Pay out's banners share the height of one with an action button (a small
 * button plus the banner's padding), so they don't change size between tabs
 * or for members, who get no button.
 */
export const BANNER_HEIGHT = "min-h-[3.0625rem]";

/**
 * What the company needs before it can pay creators. Companies don't have a
 * Stripe account of their own: an admin saves a card on Stripe's card page, and
 * approved payouts are charged to it. This is also where a company adds its
 * first card, which publishing an opportunity needs. A declined card is
 * replaced from its receipt. Members see what's missing but can't fix it. Card
 * details are never shown, and once a usable card is saved there's nothing to say.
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
    return (
      <Banner tone="neutral" className={BANNER_HEIGHT}>
        Saving your card with Stripe. This takes a few seconds.
      </Banner>
    );
  }

  const expired = status === "expired";

  return (
    <div className="flex flex-col gap-2">
      <Banner
        tone="error"
        className={BANNER_HEIGHT}
        actionLabel={
          isAdmin
            ? pending
              ? "Opening Stripe…"
              : expired
                ? "Replace card"
                : "Add card"
            : undefined
        }
        onAction={pending ? undefined : () => void addCard()}
      >
        {expired
          ? "Your payment card has expired. Replace it to release payments to creators."
          : "No payment card added. Add one to publish opportunities and pay creators."}
        {!isAdmin &&
          (expired ? " Ask a company admin to replace it." : " Ask a company admin to add one.")}
      </Banner>
      {error && (
        <p role="alert" className="text-body-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
