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
 * Asks for a new card once the saved one expires. Publishing an opportunity
 * needs a card and nothing removes one, so a company with payouts always has a
 * card; the only way it stops working is expiring. (A declined card is
 * replaced from its receipt.) Members see the problem but can't fix it. Card
 * details are never shown.
 */
export function PaymentCardBanner({
  payment,
  isAdmin,
}: {
  payment: PaymentCard;
  isAdmin: boolean;
}) {
  const { status, addCard, pending, error } = payment;
  if (status !== "expired") return null;

  return (
    <div className="flex flex-col gap-2">
      <Banner
        tone="error"
        className={BANNER_HEIGHT}
        actionLabel={isAdmin ? (pending ? "Opening Stripe…" : "Replace card") : undefined}
        onAction={pending ? undefined : () => void addCard()}
      >
        Your payment card has expired. Replace it to release payments to creators.
        {!isAdmin && " Ask a company admin to replace it."}
      </Banner>
      {error && (
        <p role="alert" className="text-body-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
