/**
 * Why an approved payout didn't go through, from `paymentIssue` on the row,
 * and what happens next. The backend charges again by itself once the cause is
 * fixed: a new card for card problems, the creator finishing Stripe, or the
 * dispute closing. `canRetry` marks card problems an admin may have fixed some
 * other way, such as with their bank, so they can ask for another try.
 */
export type PaymentIssue = { label: string; message: string; canRetry: boolean };

export function describePaymentIssue(issue: string | null): PaymentIssue | null {
  switch (issue) {
    case null:
      return null;
    case "payout_disputed":
      return {
        label: "On hold: dispute open",
        message:
          "A dispute was opened on this assignment before the charge went out. We'll charge it once the dispute is resolved.",
        canRetry: false,
      };
    // Applying needs a connected Stripe account, so this only happens if the
    // creator disconnects it later. Kept short; it must not read as a card
    // problem, which would offer the card actions.
    case "creator_not_ready":
    case "creator_account_missing":
      return {
        label: "On hold",
        message: "This payment is on hold. We'll charge it automatically once it can go through.",
        canRetry: false,
      };
    case "company_card_missing":
      return {
        label: "No payment card",
        message: "There's no card on file. Add one and we'll charge it automatically.",
        canRetry: false,
      };
    case "company_card_expired":
      return {
        label: "Card expired",
        message: "Your saved card has expired. Add a new card and we'll charge it automatically.",
        canRetry: false,
      };
    default:
      return {
        label: "Card declined",
        message:
          "Your card was declined. Use a different card, or try again once your bank approves the charge.",
        canRetry: true,
      };
  }
}
