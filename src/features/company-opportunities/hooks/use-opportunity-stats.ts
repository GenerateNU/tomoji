import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { mockAnalytics } from "@/features/campaigns/lib/mock-analytics";

export type OpportunityStats = {
  /** Pending applications; null if creators claim instead of applying. */
  applicants: { value: number; capped: boolean } | null | undefined;
  spotsLeft: number;
  posts: number;
  spendCents: number;
  views: number;
};

const NONE = { value: 0, capped: false };

/**
 * NOT HOOKED UP YET: posts, spend and views are mock numbers until posts and
 * payouts store `opportunityId`. Applicants and spots are live.
 */
export function useOpportunityStats(
  opportunity: Pick<
    Doc<"opportunities">,
    "_id" | "status" | "isGated" | "maxSlots" | "numFilledSlots"
  >,
): OpportunityStats {
  const isDraft = opportunity.status === "draft";
  const applicants = useQuery(
    api.opportunities.applicantCount,
    isDraft || !opportunity.isGated ? "skip" : { opportunityId: opportunity._id },
  );
  const mock = isDraft ? { posts: 0, spendCents: 0, views: 0 } : mockAnalytics(opportunity._id);
  return {
    applicants: !opportunity.isGated ? null : isDraft ? NONE : applicants,
    spotsLeft: Math.max(0, opportunity.maxSlots - opportunity.numFilledSlots),
    posts: mock.posts,
    spendCents: mock.spendCents,
    views: mock.views,
  };
}
