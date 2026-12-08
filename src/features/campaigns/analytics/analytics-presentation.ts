import type { AnalyticsOverview } from "./api-types";

/** Shared display rows may describe opportunities or entire campaigns. */
export type AnalyticsBreakdownRow = Omit<AnalyticsOverview["opportunities"][number], "id"> & {
  id: string | null;
  /** Company breakdowns use each campaign's budget; opportunity rows use the shared total. */
  budgetAmount?: number | null;
};

export type AnalyticsPresentationOverview = Pick<
  AnalyticsOverview,
  | "currency"
  | "spentAmount"
  | "baseAmount"
  | "cpmAmount"
  | "paidPostCount"
  | "postCount"
  | "metrics"
> & {
  budgetAmount: number | null;
  opportunities: AnalyticsBreakdownRow[];
};

export type AnalyticsBreakdown = {
  title: string;
  singular: string;
  emptyTitle: string;
  budgetLabel?: string;
};

export const OPPORTUNITY_BREAKDOWN: AnalyticsBreakdown = {
  title: "By opportunity",
  singular: "Opportunity",
  emptyTitle: "No opportunities yet",
  budgetLabel: "Campaign budget used",
};
