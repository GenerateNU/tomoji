import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";

/**
 * A campaign's views and spend. Undefined while it loads, and for a draft,
 * which has no posts or payouts to count yet.
 *
 * Views come from the daily X sync, so they stay 0 on a deployment where the
 * sync is off. `CampaignCard` reads `postsWithoutMetrics` to tell that apart
 * from a campaign nobody watched.
 */
export function useCampaignMetrics(campaignId: Id<"campaigns">, isDraft: boolean) {
  return useQuery(api.campaigns.metrics, isDraft ? "skip" : { campaignId });
}
