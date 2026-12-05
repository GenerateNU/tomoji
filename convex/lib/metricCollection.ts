import type { Doc } from "../_generated/dataModel";

/** The actual close time; legacy scheduled dates no longer stop collection. */
export function campaignMetricsEnd(campaign: Pick<Doc<"campaigns">, "closedAt">): number | null {
  return campaign.closedAt ?? null;
}

/** Pausing recruitment does not stop Analytics; closing does. */
export function isCampaignCollectingMetrics(campaign: Doc<"campaigns"> | null, now: number) {
  if (!campaign || (campaign.status !== "open" && campaign.status !== "paused")) return false;
  const end = campaignMetricsEnd(campaign);
  return end === null || now < end;
}

/** Known historical cutoff only. A null end does not certify that collection is active. */
export function analyticsCollectionEndsAt(
  post: Doc<"posts">,
  assignment: Doc<"assignments"> | null,
  campaign: Doc<"campaigns"> | null,
): number | null {
  const times = [
    campaign ? campaignMetricsEnd(campaign) : null,
    post.removedAt,
    assignment?.cancelledAt,
  ].filter((time): time is number => time !== undefined && time !== null);
  return times.length ? Math.min(...times) : null;
}

/** Current Analytics reads do not depend on the separate earnings verification clock. */
export function isPostCollectingAnalytics(
  post: Doc<"posts">,
  assignment: Doc<"assignments"> | null,
  campaign: Doc<"campaigns"> | null,
  now: number,
) {
  return (
    post.isActive &&
    post.isVerified &&
    post.removedAt === undefined &&
    assignment !== null &&
    assignment.status !== "cancelled" &&
    campaign !== null &&
    assignment.campaignId === post.campaignId &&
    campaign._id === post.campaignId &&
    assignment.companyId === campaign.companyId &&
    isCampaignCollectingMetrics(campaign, now)
  );
}
