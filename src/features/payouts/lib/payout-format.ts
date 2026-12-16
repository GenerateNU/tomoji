import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { formatCurrency } from "@/features/earnings/lib/earnings-format";
import { describePaymentIssue } from "./payout-issues";

export type CompanyPayout = FunctionReturnType<typeof api.payouts.listForCompany>["page"][number];
type Amounts = FunctionReturnType<typeof api.payouts.companyTotals>["paidOut"];

export { formatCurrency };

/** A per-currency total, e.g. "$2,750.00", or "$2,750.00 + CA$40.00" across currencies. */
export function formatAmounts(amounts: Amounts): string {
  if (amounts.length === 0) return formatCurrency(0, "usd");
  return amounts.map(({ amount, currency }) => formatCurrency(amount, currency)).join(" + ");
}

/** The Compensation column: what this payout is for and the rate behind it, "$300.00 • $4.00 CPM". */
export function formatCompensation(payout: CompanyPayout): string {
  const amount = formatCurrency(payout.amount, payout.currency);
  if (payout.cpmRateCents === null) return amount;
  return `${amount} • ${formatCurrency(payout.cpmRateCents, payout.currency)} CPM`;
}

const LONG_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** e.g. "Oct 30, 2026". */
export const formatLongDate = (at: number) => LONG_DATE.format(at);

/**
 * Where an approved payout's money is. Only `transferred` means it reached the
 * creator's Stripe balance; the rest say why there is no paid date yet.
 */
export function paymentStatusLabel(payout: CompanyPayout): string {
  switch (payout.paymentStatus) {
    case "transferred":
      return payout.transferredAt === undefined ? "Paid" : formatLongDate(payout.transferredAt);
    case "needsAttention":
      return describePaymentIssue(payout.paymentIssue)?.label ?? "Needs attention";
    case "notStarted":
    case "queued":
    case "processing":
      return "Processing";
  }
}

/** "Abby S.", for confirmations that name one creator. */
export function shortName(firstName: string, lastName: string): string {
  const initial = lastName.trim().charAt(0);
  return initial ? `${firstName} ${initial}.` : firstName;
}
