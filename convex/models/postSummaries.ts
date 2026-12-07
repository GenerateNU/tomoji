import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";

// Posts reach a creator through submission → assignment, so the read walks the
// creator's assignments. Past this many per status, the summary covers the most
// recent ones and `isPartial` is set.
const MAX_ASSIGNMENTS_PER_STATUS = 200;
// A post can only exist on an assignment that is running or finished.
const POSTING_STATUSES = ["active", "completed"] as const;

export const postSummaryRange = v.object({
  from: v.number(),
  previousFrom: v.union(v.number(), v.null()),
});
export type PostSummaryRange = Infer<typeof postSummaryRange>;

const periodPostStats = v.object({
  posts: v.number(),
  // Null when no post in the period has the count yet.
  averageViews: v.union(v.number(), v.null()),
  averageLikes: v.union(v.number(), v.null()),
});
type PeriodPostStats = Infer<typeof periodPostStats>;

export const postSummary = v.object({
  current: periodPostStats,
  previous: v.union(periodPostStats, v.null()),
  isPartial: v.boolean(),
});
export type PostSummary = Infer<typeof postSummary>;

function average(values: (number | undefined)[]): number | null {
  const known = values.filter((value) => value !== undefined);
  if (known.length === 0) return null;
  return Math.round(known.reduce((sum, value) => sum + value, 0) / known.length);
}

function periodStats(posts: Doc<"posts">[]): PeriodPostStats {
  return {
    posts: posts.length,
    averageViews: average(posts.map((post) => post.views)),
    averageLikes: average(posts.map((post) => post.likes)),
  };
}

/**
 * Per-post averages for the creator's verified, active posts that went live
 * since `from`, and with `previousFrom` for those from then until `from`, for
 * the percentage change. Views and likes are each post's latest counts from X.
 * A post without a count yet is left out of that average rather than read as
 * zero.
 *
 * @throws `invalid_state` with `summary_range_invalid` if `previousFrom` isn't before `from`.
 */
export async function getPostSummary(
  ctx: QueryCtx,
  creatorId: Id<"creators">,
  { from, previousFrom }: PostSummaryRange,
): Promise<PostSummary> {
  if (previousFrom !== null && previousFrom >= from) {
    throw apiError("invalid_state", { reason: "summary_range_invalid" });
  }
  const since = previousFrom ?? from;
  let isPartial = false;
  const current: Doc<"posts">[] = [];
  const previous: Doc<"posts">[] = [];

  for (const status of POSTING_STATUSES) {
    const rows = await ctx.db
      .query("assignments")
      .withIndex("by_creatorId_and_status", (q) =>
        q.eq("creatorId", creatorId).eq("status", status),
      )
      .order("desc")
      .take(MAX_ASSIGNMENTS_PER_STATUS + 1);
    if (rows.length > MAX_ASSIGNMENTS_PER_STATUS) isPartial = true;

    for (const assignment of rows.slice(0, MAX_ASSIGNMENTS_PER_STATUS)) {
      const submissions = await ctx.db
        .query("submissions")
        .withIndex("by_assignmentId_and_deliverableId", (q) => q.eq("assignmentId", assignment._id))
        .take(50);
      for (const submission of submissions) {
        // A submission has at most one active post; replaced links are inactive.
        const post = await ctx.db
          .query("posts")
          .withIndex("by_submissionId_and_isActive", (q) =>
            q.eq("submissionId", submission._id).eq("isActive", true),
          )
          .first();
        if (post === null || !post.isVerified || post.postedAt === undefined) continue;
        if (post.postedAt >= from) current.push(post);
        else if (post.postedAt >= since) previous.push(post);
      }
    }
  }

  return {
    current: periodStats(current),
    previous: previousFrom === null ? null : periodStats(previous),
    isPartial,
  };
}
