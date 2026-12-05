import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type CreatorRow = FunctionReturnType<
  typeof api.assignments.listCampaignCreators
>["rows"][number];

export type CreatorSortKey = "creatorName" | "opportunityTitle" | "posts" | "earnings";
export type CreatorSort = { key: CreatorSortKey; direction: "ascending" | "descending" };

/** Rows whose creator or opportunity title contains `search`, limited to one opportunity if given. */
export function filterCreatorRows(
  rows: CreatorRow[],
  { search, opportunityId }: { search: string; opportunityId: string },
): CreatorRow[] {
  const needle = search.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (opportunityId === "all" || row.opportunityId === opportunityId) &&
      (needle === "" ||
        row.creatorName.toLowerCase().includes(needle) ||
        row.opportunityTitle.toLowerCase().includes(needle)),
  );
}

/** A sorted copy; equal values fall back to the assignment id so the order is stable. */
export function sortCreatorRows(rows: CreatorRow[], { key, direction }: CreatorSort): CreatorRow[] {
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const first = a[key];
    const second = b[key];
    const order =
      typeof first === "number" && typeof second === "number"
        ? first - second
        : String(first).localeCompare(String(second));
    return sign * order || a.assignmentId.localeCompare(b.assignmentId);
  });
}

/** The distinct opportunities in `rows`, by title. */
export function opportunityOptions(rows: CreatorRow[]): { value: string; label: string }[] {
  return [...new Map(rows.map((row) => [row.opportunityId, row.opportunityTitle]))]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
