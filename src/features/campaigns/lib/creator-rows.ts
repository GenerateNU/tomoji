import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type CreatorRow = FunctionReturnType<
  typeof api.assignments.listCampaignCreators
>["rows"][number];

/** A creator as the table shows them: the whole campaign, or just one opportunity. */
export type CreatorViewRow = {
  row: CreatorRow;
  opportunityTitle: string;
  /** Other opportunities the creator is on, hidden behind the first title. */
  moreCount: number;
  posts: number;
  earnings: number;
};

export type CreatorSortKey = "creatorName" | "opportunityTitle" | "posts" | "earnings";
export type CreatorSort = { key: CreatorSortKey; direction: "ascending" | "descending" };

/**
 * Rows as the table shows them. "all" keeps every creator with their first
 * opportunity and campaign totals; an opportunity id keeps only that
 * opportunity's creators, with posts and earnings from that opportunity alone.
 */
export function viewCreatorRows(rows: CreatorRow[], opportunityId: string): CreatorViewRow[] {
  if (opportunityId === "all") {
    return rows.map((row) => ({
      row,
      opportunityTitle: row.opportunities[0].opportunityTitle,
      moreCount: row.opportunities.length - 1,
      posts: row.posts,
      earnings: row.earnings,
    }));
  }
  return rows.flatMap((row) => {
    const entries = row.opportunities.filter((entry) => entry.opportunityId === opportunityId);
    if (entries.length === 0) return [];
    return [
      {
        row,
        opportunityTitle: entries[0].opportunityTitle,
        moreCount: 0,
        posts: entries.reduce((sum, entry) => sum + entry.posts, 0),
        earnings: entries.reduce((sum, entry) => sum + entry.earnings, 0),
      },
    ];
  });
}

/** Rows whose creator name contains `search`, ignoring case. */
export function filterCreatorRows(rows: CreatorRow[], search: string): CreatorRow[] {
  const needle = search.trim().toLowerCase();
  if (needle === "") return rows;
  return rows.filter((row) => row.creatorName.toLowerCase().includes(needle));
}

/**
 * A sorted copy. Equal values keep their incoming (server) order: the sort is
 * stable, so no tie-break is needed.
 */
export function sortCreatorRows(
  rows: CreatorViewRow[],
  { key, direction }: CreatorSort,
): CreatorViewRow[] {
  const sign = direction === "ascending" ? 1 : -1;
  const value = (view: CreatorViewRow) =>
    key === "creatorName" ? view.row.creatorName : view[key];
  return [...rows].sort((a, b) => {
    const first = value(a);
    const second = value(b);
    const order =
      typeof first === "number" && typeof second === "number"
        ? first - second
        : String(first).localeCompare(String(second));
    return sign * order;
  });
}

/** The distinct opportunities across `rows`, by title. */
export function opportunityOptions(rows: CreatorRow[]): { value: string; label: string }[] {
  return [
    ...new Map(
      rows.flatMap((row) =>
        row.opportunities.map((entry) => [entry.opportunityId, entry.opportunityTitle] as const),
      ),
    ),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The selected opportunity if it is still listed, otherwise "all". */
export function resolveOpportunityFilter(selected: string, options: { value: string }[]): string {
  return options.some((option) => option.value === selected) ? selected : "all";
}
