import type { CompanyPayout } from "./payout-format";

export type PayoutSortKey = "creator" | "compensation" | "campaign" | "paid" | "amount";
export type PayoutSort = { key: PayoutSortKey; direction: "ascending" | "descending" } | null;

const compare: Record<PayoutSortKey, (a: CompanyPayout, b: CompanyPayout) => number> = {
  creator: (a, b) => a.creatorName.localeCompare(b.creatorName),
  // Compensation reads "$300.00 • $4.00 CPM": the rate first, then the amount.
  compensation: (a, b) => (a.cpmRateCents ?? 0) - (b.cpmRateCents ?? 0) || a.amount - b.amount,
  campaign: (a, b) => (a.campaignTitle ?? "").localeCompare(b.campaignTitle ?? ""),
  // Not yet paid sorts after every paid date.
  paid: (a, b) =>
    (a.transferredAt ?? Number.MAX_SAFE_INTEGER) - (b.transferredAt ?? Number.MAX_SAFE_INTEGER),
  amount: (a, b) => a.amount - b.amount,
};

/**
 * The rows in the chosen order, or as the server sent them (newest first) when
 * nothing is chosen. Sorts only the rows loaded so far, as Applications does.
 */
export function sortPayouts(rows: CompanyPayout[], sort: PayoutSort): CompanyPayout[] {
  if (sort === null) return rows;
  const sorted = [...rows].sort(compare[sort.key]);
  return sort.direction === "ascending" ? sorted : sorted.reverse();
}

/** A new column sorts ascending; the same column flips. */
export function nextSort(current: PayoutSort, key: PayoutSortKey): PayoutSort {
  if (current?.key !== key) return { key, direction: "ascending" };
  return { key, direction: current.direction === "ascending" ? "descending" : "ascending" };
}
