import type { Doc } from "../_generated/dataModel";
import { EARNING_WINDOW_MS } from "./earningsCalculator";
import { DAY_MS } from "./time";

/** Daily collection has two days of margin beyond the unchanged 30-day earnings window. */
export const POST_METRICS_WINDOW_MS = EARNING_WINDOW_MS + 2 * DAY_MS;

/** Original verification anchors collection; legacy unknown timing never starts a new window. */
export function postMetricsEnd(post: Pick<Doc<"posts">, "firstVerifiedAt">): number | null {
  const start = post.firstVerifiedAt;
  if (start === undefined || !Number.isSafeInteger(start) || start < 0) return null;
  const end = start + POST_METRICS_WINDOW_MS;
  return Number.isSafeInteger(end) ? end : null;
}

/** Known historical cutoff only. A null end does not certify that collection is active. */
export function analyticsCollectionEndsAt(
  post: Doc<"posts">,
  assignment: Doc<"assignments"> | null,
  _campaign: Doc<"campaigns"> | null,
): number | null {
  const times = [postMetricsEnd(post), post.removedAt, assignment?.cancelledAt].filter(
    (time): time is number => time !== undefined && time !== null,
  );
  return times.length ? Math.min(...times) : null;
}

/** Campaign closure ends recruitment, not an accepted post's collection window. */
export function isPostCollectingAnalytics(
  post: Doc<"posts">,
  assignment: Doc<"assignments"> | null,
  campaign: Doc<"campaigns"> | null,
  now: number,
) {
  const end = postMetricsEnd(post);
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
    end !== null &&
    now >= post.firstVerifiedAt! &&
    now <= end
  );
}
