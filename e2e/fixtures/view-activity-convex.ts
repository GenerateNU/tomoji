import { getFunctionName, type FunctionReference } from "convex/server";

/**
 * One creator's daily view accrual, shaped like `creators.myViewActivity`; no
 * calls reach a Convex deployment. The spec freezes the clock, so the dates
 * below sit inside the window the component asks for.
 *
 * `?activity=empty` is a creator nothing has been read for yet,
 * `?activity=loading` holds the query in flight, and `?activity=partial` adds
 * the read-budget warning.
 */
const flags = new URLSearchParams(location.search);

const DAYS = [
  { date: "2026-11-30", postsMeasured: 3, newViews: 1_200 },
  { date: "2026-12-01", postsMeasured: 3, newViews: 450 },
  // A day that was read but brought nothing: distinct from a day with no reading.
  { date: "2026-12-02", postsMeasured: 2, newViews: 0 },
  { date: "2026-11-24", postsMeasured: 1, newViews: 60 },
  { date: "2026-09-14", postsMeasured: 1, newViews: 15_000 },
];

export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true };
}

export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  if (args === "skip") return undefined;
  if (getFunctionName(reference) !== "creators:myViewActivity") return undefined;
  if (flags.get("activity") === "loading") return undefined;
  return {
    days: flags.get("activity") === "empty" ? [] : DAYS,
    isPartial: flags.get("activity") === "partial",
  };
}

export { useMutation } from "./mutation-double";
