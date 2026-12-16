import { errorMessage, errorReason } from "@/lib/errors";

/** Shown when publishing or resuming an opportunity is refused for want of a card. */
export const PAYMENT_CARD_REQUIRED =
  "Publishing needs a payment card. A company admin can add one on the Pay out page.";

/** Copy for the reasons a payout approval can be refused. */
export function approvalErrorMessage(error: unknown): string {
  switch (errorReason(error)) {
    case "payment_method_required":
      return "Add a valid payment card before paying creators.";
    case "payout_disputed":
      return "This payment is on hold while a dispute is open.";
    case "too_many_payouts":
      return "Pay up to 50 creators at a time.";
    default:
      return errorMessage(error, {
        forbidden: "Only a company admin can pay creators.",
        not_found: "This payment is no longer available.",
      });
  }
}
