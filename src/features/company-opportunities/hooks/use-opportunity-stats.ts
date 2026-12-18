import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";

/** One opportunity's figures, as `opportunities.stats` reports them. */
export type OpportunityPerformance = {
  posts: number;
  views: number;
  postsWithoutMetrics: number;
  spendCents: number;
};

export type OpportunityStats = {
  /** Pending applications; null if creators claim instead of applying. */
  applicants: { value: number; capped: boolean } | null | undefined;
  spotsLeft: number;
  /** Undefined until the campaign's figures arrive. */
  performance: OpportunityPerformance | undefined;
};

const NONE = { value: 0, capped: false };
const EMPTY: OpportunityPerformance = {
  posts: 0,
  views: 0,
  postsWithoutMetrics: 0,
  spendCents: 0,
};

/**
 * An opportunity's headline figures. `performance` comes from the campaign-wide
 * read the list already holds, so adding a card costs no extra query; applicants
 * stay per-opportunity because only gated ones have any.
 */
export function useOpportunityStats(
  opportunity: Pick<
    Doc<"opportunities">,
    "_id" | "status" | "isGated" | "maxSlots" | "numFilledSlots"
  >,
  performance: OpportunityPerformance | undefined,
): OpportunityStats {
  const isDraft = opportunity.status === "draft";
  const applicants = useQuery(
    api.opportunities.applicantCount,
    isDraft || !opportunity.isGated ? "skip" : { opportunityId: opportunity._id },
  );
  return {
    applicants: !opportunity.isGated ? null : isDraft ? NONE : applicants,
    spotsLeft: Math.max(0, opportunity.maxSlots - opportunity.numFilledSlots),
    // A draft has no posts or payouts, so it needs nothing from the deployment.
    performance: isDraft ? EMPTY : performance,
  };
}
