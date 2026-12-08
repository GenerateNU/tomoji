import type { WithoutSystemFields } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { requireNonBlank } from "../lib/validation";
import { postMetricCounters } from "../schemas/postMetricSnapshots.schema";

export const METRIC_FIELDS = ["views", "likes", "comments", "reposts", "quotes"] as const;
export type PostMetricCounters = Infer<typeof postMetricCounters>;

export const postMetricObservation = postMetricCounters.extend({
  postId: v.id("posts"),
  observedAt: v.number(),
  sourceKey: v.string(),
});
type PostMetricObservation = Infer<typeof postMetricObservation>;
type PreparedSnapshot =
  | { existing: Doc<"postMetricSnapshots"> }
  | { document: WithoutSystemFields<Doc<"postMetricSnapshots">> };

/**
 * Check all expected failures before a caller writes its separate earnings evidence.
 * Replaying the same observation is safe, even if the local clock moved backwards.
 */
export async function preparePostMetricSnapshot(
  ctx: MutationCtx,
  args: PostMetricObservation,
): Promise<PreparedSnapshot> {
  const sourceKey = requireNonBlank(args.sourceKey, "sourceKey", 512);
  const existing = await ctx.db
    .query("postMetricSnapshots")
    .withIndex("by_postId_and_sourceKey", (q) =>
      q.eq("postId", args.postId).eq("sourceKey", sourceKey),
    )
    .unique();
  if (existing !== null) {
    if (
      existing.observedAt !== args.observedAt ||
      METRIC_FIELDS.some((field) => existing[field] !== args[field])
    ) {
      throw apiError("conflict", { reason: "metric_snapshot_conflict" });
    }
    return { existing };
  }
  const now = Date.now();
  if (
    !Number.isSafeInteger(args.observedAt) ||
    args.observedAt < 0 ||
    args.observedAt > now ||
    !METRIC_FIELDS.some((field) => args[field] !== undefined) ||
    METRIC_FIELDS.some((field) => {
      const value = args[field];
      return value !== undefined && (!Number.isSafeInteger(value) || value < 0);
    })
  ) {
    throw apiError("invalid_state", { reason: "metric_snapshot_invalid" });
  }
  if ((await ctx.db.get("posts", args.postId)) === null) {
    throw apiError("not_found", { resource: "post" });
  }
  return { document: { ...args, sourceKey, receivedAt: now } };
}

/** Persist a validated observation in the same transaction as its latest counters. */
export async function savePreparedPostMetricSnapshot(
  ctx: MutationCtx,
  prepared: PreparedSnapshot,
): Promise<Doc<"postMetricSnapshots">> {
  if ("existing" in prepared) return prepared.existing;
  const id = await ctx.db.insert("postMetricSnapshots", prepared.document);
  return (await ctx.db.get("postMetricSnapshots", id))!;
}

/** Append trusted historical evidence without inventing unobserved counters. */
export async function recordPostMetricSnapshot(
  ctx: MutationCtx,
  args: PostMetricObservation,
): Promise<Doc<"postMetricSnapshots">> {
  return savePreparedPostMetricSnapshot(ctx, await preparePostMetricSnapshot(ctx, args));
}
