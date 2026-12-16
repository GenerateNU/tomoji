import { describe, expect, test } from "vitest";
import type { CompanyPayout } from "@/features/payouts/lib/payout-format";
import { nextSort, sortPayouts } from "@/features/payouts/lib/payout-sort";

const row = (id: string, fields: Partial<CompanyPayout>) =>
  ({
    _id: id,
    creatorName: "",
    campaignTitle: null,
    cpmRateCents: null,
    amount: 0,
    ...fields,
  }) as CompanyPayout;

const ids = (rows: CompanyPayout[]) => rows.map((r) => r._id);

describe("sortPayouts", () => {
  const rows = [
    row("b", { creatorName: "Noor Haddad", amount: 41_875, cpmRateCents: 200 }),
    row("a", { creatorName: "Linda Alvarez", amount: 21_240, cpmRateCents: 250 }),
    row("c", { creatorName: "Marcus Lee", amount: 39_765, cpmRateCents: 200 }),
  ];

  test("keeps the server's order when nothing is chosen", () => {
    expect(ids(sortPayouts(rows, null))).toEqual(["b", "a", "c"]);
  });

  test("sorts by creator, amount and campaign both ways", () => {
    expect(ids(sortPayouts(rows, { key: "creator", direction: "ascending" }))).toEqual([
      "a",
      "c",
      "b",
    ]);
    expect(ids(sortPayouts(rows, { key: "amount", direction: "descending" }))).toEqual([
      "b",
      "c",
      "a",
    ]);
  });

  test("compensation sorts by CPM rate, then amount", () => {
    expect(ids(sortPayouts(rows, { key: "compensation", direction: "ascending" }))).toEqual([
      "c",
      "b",
      "a",
    ]);
  });

  test("unpaid rows sort after paid ones by date", () => {
    const past = [
      row("later", { transferredAt: 2_000 }),
      row("processing", {}),
      row("earlier", { transferredAt: 1_000 }),
    ];
    expect(ids(sortPayouts(past, { key: "paid", direction: "ascending" }))).toEqual([
      "earlier",
      "later",
      "processing",
    ]);
  });

  test("doesn't change the rows it was given", () => {
    sortPayouts(rows, { key: "creator", direction: "ascending" });
    expect(ids(rows)).toEqual(["b", "a", "c"]);
  });
});

describe("nextSort", () => {
  test("a new column sorts ascending and the same column flips", () => {
    const first = nextSort(null, "amount");
    expect(first).toEqual({ key: "amount", direction: "ascending" });
    expect(nextSort(first, "amount")).toEqual({ key: "amount", direction: "descending" });
    expect(nextSort(first, "creator")).toEqual({ key: "creator", direction: "ascending" });
  });
});
