import type { Id } from "@convex/_generated/dataModel";
import { mockCampaignMetrics } from "../lib/mock-analytics";

/**
 * NOT HOOKED UP YET: returns mock numbers. The backend query `campaigns.metrics`
 * is built and tested, but views stay empty until the daily X sync is enabled
 * on the deployment. To connect it, replace the body with:
 *
 *   return useQuery(api.campaigns.metrics, isDraft ? "skip" : { campaignId });
 *
 * `CampaignCard` already handles its loading, "—", and "not counted yet" states.
 */
export function useCampaignMetrics(campaignId: Id<"campaigns">, isDraft: boolean) {
  // Drafts have no posts or payouts yet.
  return isDraft ? undefined : mockCampaignMetrics(campaignId);
}
