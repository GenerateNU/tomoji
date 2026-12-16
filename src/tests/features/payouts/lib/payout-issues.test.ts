import { describe, expect, test } from "vitest";
import { describePaymentIssue } from "@/features/payouts/lib/payout-issues";

describe("describePaymentIssue", () => {
  test("says nothing when the payment went through", () => {
    expect(describePaymentIssue(null)).toBeNull();
  });

  test("a dispute hold isn't a card problem and can't be retried", () => {
    expect(describePaymentIssue("payout_disputed")).toMatchObject({
      label: "On hold: dispute open",
      canRetry: false,
    });
  });

  test("Stripe decline codes read as a declined card the admin can retry", () => {
    for (const code of ["card_declined", "insufficient_funds", "do_not_honor"]) {
      expect(describePaymentIssue(code)).toMatchObject({ label: "Card declined", canRetry: true });
    }
  });

  test("a creator without Stripe is on hold, not blamed on the card", () => {
    for (const code of ["creator_not_ready", "creator_account_missing"]) {
      expect(describePaymentIssue(code)).toMatchObject({ label: "On hold", canRetry: false });
    }
  });
});
