import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { v, type Infer } from "convex/values";
import { EARNING_WINDOW_MS } from "../lib/earningsCalculator";
import { apiError } from "../lib/errors";
import { isPostCollectingAnalytics } from "../lib/metricCollection";
import { requireNonBlank } from "../lib/validation";
import type { earningsVariableHoldReason } from "../schemas/deliverableEarnings.schema";
import { MAX_DELIVERABLES } from "./deliverableDrafts";
import { bringForwardEarningsSchedule, ensureEarningsSchedule } from "./earningsSchedules";

/** One durable agreement per assigned deliverable, independent of post replacement. */
export async function getDeliverableEarnings(
  ctx: QueryCtx | MutationCtx,
  assignmentId: Id<"assignments">,
  deliverableId: Id<"deliverables">,
): Promise<Doc<"deliverableEarnings"> | null> {
  return await ctx.db
    .query("deliverableEarnings")
    .withIndex("by_assignmentId_and_deliverableId", (q) =>
      q.eq("assignmentId", assignmentId).eq("deliverableId", deliverableId),
    )
    .unique();
}

/** Persists cancellation on every agreement in the same transaction as the assignment. */
export async function recordAssignmentEarningsCancellation(
  ctx: MutationCtx,
  assignmentId: Id<"assignments">,
  cancelledAt: number,
): Promise<void> {
  const agreements = await ctx.db
    .query("deliverableEarnings")
    .withIndex("by_assignmentId_and_deliverableId", (q) => q.eq("assignmentId", assignmentId))
    .take(MAX_DELIVERABLES + 1);
  if (agreements.length > MAX_DELIVERABLES) {
    throw apiError("conflict", { reason: "earning_agreement_assignment_limit" });
  }
  for (const earnings of agreements) {
    if (earnings.cutoffAt === undefined || cancelledAt < earnings.cutoffAt) {
      await ctx.db.patch("deliverableEarnings", earnings._id, {
        cutoffAt: cancelledAt,
        cutoffReason: "cancelled",
      });
    }
  }
}

async function requirePostContext(ctx: MutationCtx, postId: Id<"posts">) {
  const post = await ctx.db.get("posts", postId);
  const submission = post && (await ctx.db.get("submissions", post.submissionId));
  const assignment = submission && (await ctx.db.get("assignments", submission.assignmentId));
  if (!post || !submission || !assignment) {
    throw apiError("not_found", { resource: "post" });
  }
  return { post, submission, assignment };
}

/** Called in the verification transaction; no historical time is inferred from postedAt. */
export async function initializePostEarnings(
  ctx: MutationCtx,
  postId: Id<"posts">,
  verifiedAt: number,
): Promise<Doc<"deliverableEarnings"> | null> {
  const { post, submission, assignment } = await requirePostContext(ctx, postId);
  const existing = await getDeliverableEarnings(ctx, assignment._id, submission.deliverableId);
  if (existing !== null) {
    await ensureEarningsSchedule(ctx, existing._id);
    if (existing.postId !== postId && existing.variableHoldReason !== "post_replaced") {
      await ctx.db.patch("deliverableEarnings", existing._id, {
        variableHoldReason: "post_replaced",
      });
      return { ...existing, variableHoldReason: "post_replaced" };
    }
    return existing;
  }
  // Old unverified rows may have lost an earlier verification. Only tracked new
  // posts or a recorded original time can establish an agreement automatically.
  if (
    post.earningsTimingUnknown ||
    (post.firstVerifiedAt === undefined && post.earningsTrackingVersion === undefined)
  ) {
    if (!post.earningsTimingUnknown) {
      await ctx.db.patch("posts", postId, { earningsTimingUnknown: true });
    }
    return null;
  }
  const startedAt = post.firstVerifiedAt ?? verifiedAt;
  const endsAt = startedAt + EARNING_WINDOW_MS;
  if (
    !Number.isSafeInteger(startedAt) ||
    startedAt < 0 ||
    startedAt > Date.now() ||
    !Number.isSafeInteger(endsAt)
  ) {
    throw apiError("invalid_state", { reason: "earnings_time_invalid" });
  }
  const earningsId = await ctx.db.insert("deliverableEarnings", {
    assignmentId: assignment._id,
    deliverableId: submission.deliverableId,
    postId,
    creatorId: assignment.creatorId,
    companyId: assignment.companyId,
    campaignId: assignment.campaignId,
    fixedFeeCents: assignment.fixedFeeCents,
    cpmRateCents: assignment.cpmRateCents,
    paymentCapCents: assignment.paymentCapCents,
    currency: "usd",
    policyVersion: 1,
    startedAt,
    endsAt,
  });
  await ensureEarningsSchedule(ctx, earningsId);
  return (await ctx.db.get("deliverableEarnings", earningsId))!;
}

/** Stops automatic view attribution without changing the original earning agreement. */
export async function holdPostEarnings(
  ctx: MutationCtx,
  postId: Id<"posts">,
  reason: Infer<typeof earningsVariableHoldReason>,
): Promise<void> {
  const { post, submission, assignment } = await requirePostContext(ctx, postId);
  const earnings = await getDeliverableEarnings(ctx, assignment._id, submission.deliverableId);
  if (earnings !== null) {
    // Revoking verification must not erase the original clock used by campaign
    // closure. Recover only from the immutable agreement, never from publication.
    if (post.firstVerifiedAt === undefined) {
      await ctx.db.patch("posts", postId, { firstVerifiedAt: earnings.startedAt });
    }
    // A counter correction must not hide the stronger content-attribution problem.
    const variableHoldReason =
      earnings.variableHoldReason === "post_replaced" ||
      (earnings.variableHoldReason === "verification_changed" &&
        reason === "metric_count_regressed")
        ? earnings.variableHoldReason
        : reason;
    await ctx.db.patch("deliverableEarnings", earnings._id, { variableHoldReason });
  } else if (post.isVerified && post.firstVerifiedAt === undefined) {
    await ctx.db.patch("posts", postId, { earningsTimingUnknown: true });
  }
}

export const postViewObservation = v.object({
  postId: v.id("posts"),
  observedAt: v.number(),
  views: v.number(),
  likes: v.optional(v.number()),
  comments: v.optional(v.number()),
  reposts: v.optional(v.number()),
  quotes: v.optional(v.number()),
  sourceKey: v.string(),
});

/** Checks chronological neighbors so delayed evidence cannot hide a decrease and rebound. */
async function holdRegressingViewEvidence(
  ctx: MutationCtx,
  post: Doc<"posts">,
  observation: Infer<typeof postViewObservation>,
): Promise<void> {
  const submission = await ctx.db.get("submissions", post.submissionId);
  if (submission === null) return;
  const earnings = await getDeliverableEarnings(
    ctx,
    submission.assignmentId,
    submission.deliverableId,
  );
  // Every observation is still stored while held. Attribution holds never clear
  // automatically; the metric-hold clearer rechecks all eligible evidence before
  // releasing it, including observations received while this check was skipped.
  if (
    earnings === null ||
    earnings.postId !== post._id ||
    earnings.variableHoldReason !== undefined
  )
    return;
  const assignment = await ctx.db.get("assignments", submission.assignmentId);
  const effectiveEnd = Math.min(
    earnings.endsAt,
    earnings.cutoffAt ?? Infinity,
    assignment?.cancelledAt ?? Infinity,
  );
  // Counts before the baseline or after accrual ends cannot create a view-earnings regression.
  if (observation.observedAt < earnings.startedAt || observation.observedAt > effectiveEnd) return;
  const [previous, next] = await Promise.all([
    ctx.db
      .query("postViewSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q
          .eq("postId", post._id)
          .gte("observedAt", earnings.startedAt)
          .lt("observedAt", observation.observedAt),
      )
      .order("desc")
      .first(),
    ctx.db
      .query("postViewSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q
          .eq("postId", post._id)
          .gt("observedAt", observation.observedAt)
          .lte("observedAt", effectiveEnd),
      )
      .first(),
  ]);
  if (
    (previous !== null && previous.views > observation.views) ||
    (next !== null && observation.views > next.views)
  ) {
    await ctx.db.patch("deliverableEarnings", earnings._id, {
      variableHoldReason: "metric_count_regressed",
    });
  }
}

// Bound the read work for one removal transaction. A longer eligible history keeps
// its hold for reconciliation; a partial scan must never authorize clearing it.
const MAX_REGRESSION_RECHECK_SNAPSHOTS = 1_000;

async function clearMetricRegressionHold(
  ctx: MutationCtx,
  earnings: Doc<"deliverableEarnings">,
  effectiveEnd: number,
): Promise<boolean> {
  if (earnings.variableHoldReason !== "metric_count_regressed" || effectiveEnd < earnings.startedAt)
    return false;
  const snapshots = await ctx.db
    .query("postViewSnapshots")
    .withIndex("by_postId_and_observedAt", (q) =>
      q
        .eq("postId", earnings.postId)
        .gte("observedAt", earnings.startedAt)
        .lte("observedAt", effectiveEnd),
    )
    .take(MAX_REGRESSION_RECHECK_SNAPSHOTS + 1);
  if (snapshots.length > MAX_REGRESSION_RECHECK_SNAPSHOTS) return false;
  for (const [index, snapshot] of snapshots.entries()) {
    if (
      !Number.isSafeInteger(snapshot.views) ||
      snapshot.views < 0 ||
      (index > 0 && snapshots[index - 1].views > snapshot.views)
    )
      return false;
  }
  await ctx.db.patch("deliverableEarnings", earnings._id, { variableHoldReason: undefined });
  return true;
}

/** Appends immutable evidence; replay cannot rewrite history or rewind the latest count. */
export async function recordPostViewSnapshot(
  ctx: MutationCtx,
  args: Infer<typeof postViewObservation>,
): Promise<Doc<"postViewSnapshots">> {
  const sourceKey = requireNonBlank(args.sourceKey, "sourceKey", 512);
  const existing = await ctx.db
    .query("postViewSnapshots")
    .withIndex("by_postId_and_sourceKey", (q) =>
      q.eq("postId", args.postId).eq("sourceKey", sourceKey),
    )
    .unique();
  if (existing !== null) {
    if (existing.observedAt !== args.observedAt || existing.views !== args.views) {
      throw apiError("conflict", { reason: "view_snapshot_conflict" });
    }
    return existing;
  }
  const now = Date.now();
  if (
    !Number.isSafeInteger(args.observedAt) ||
    args.observedAt < 0 ||
    args.observedAt > now ||
    !Number.isSafeInteger(args.views) ||
    args.views < 0 ||
    [args.likes, args.comments, args.reposts, args.quotes].some(
      (count) => count !== undefined && (!Number.isSafeInteger(count) || count < 0),
    )
  ) {
    throw apiError("invalid_state", { reason: "view_snapshot_invalid" });
  }
  const atTime = await ctx.db
    .query("postViewSnapshots")
    .withIndex("by_postId_and_observedAt", (q) =>
      q.eq("postId", args.postId).eq("observedAt", args.observedAt),
    )
    .unique();
  if (atTime !== null) {
    // Reject aliases instead of accepting an unrecorded key that could be reused later.
    throw apiError("conflict", { reason: "view_snapshot_time_conflict" });
  }
  const post = await ctx.db.get("posts", args.postId);
  if (post === null) throw apiError("not_found", { resource: "post" });
  await holdRegressingViewEvidence(ctx, post, args);
  const snapshotId = await ctx.db.insert("postViewSnapshots", {
    ...args,
    sourceKey,
    receivedAt: now,
  });
  const submission = await ctx.db.get("submissions", post.submissionId);
  const assignment = submission ? await ctx.db.get("assignments", submission.assignmentId) : null;
  const campaign = await ctx.db.get("campaigns", post.campaignId);
  // Financial evidence outlives campaign Analytics. Never refresh frozen public totals
  // merely because the earnings collector needs a later boundary observation.
  if (
    isPostCollectingAnalytics(post, assignment, campaign, now) &&
    isPostCollectingAnalytics(post, assignment, campaign, args.observedAt) &&
    (post.viewsUpdatedAt === undefined || args.observedAt >= post.viewsUpdatedAt)
  ) {
    await ctx.db.patch("posts", post._id, { views: args.views, viewsUpdatedAt: args.observedAt });
  }
  return (await ctx.db.get("postViewSnapshots", snapshotId))!;
}

/**
 * A post X reports as gone on this many consecutive daily reads is treated as
 * removed. One absence is not evidence: X leaves posts out of a response for
 * reasons that resolve on their own, and recording a removal stops a creator's
 * earnings, so the bar is deliberately several days of agreement.
 */
export const REMOVAL_CONFIRMING_READS = 3;

/**
 * How far apart two reads must be for the second to count as another day's
 * absence. The sync reads each post once a day, but the pre-cutoff reads hit
 * the same post minutes apart, and three reads in one day are one day's
 * evidence, not three.
 */
const ABSENCE_READ_GAP_MS = 20 * 60 * 60 * 1000;

/** Why one requested post came back without counts, as the X client reports it. */
export const postReadMiss = v.object({
  postId: v.id("posts"),
  reason: v.union(
    v.literal("invalid_id"),
    v.literal("not_found"),
    v.literal("not_authorized"),
    v.literal("not_returned"),
    v.literal("malformed"),
  ),
});

export const postReadOutcomes = v.object({
  observedAt: v.number(),
  found: v.array(v.id("posts")),
  missing: v.array(postReadMiss),
});

export const confirmedRemoval = v.object({
  postId: v.id("posts"),
  removedAt: v.number(),
});

/**
 * Tracks how long each post has been absent from X and names the ones that have
 * been gone long enough to be treated as removed. The caller records those
 * removals one at a time, so one failure cannot roll back the whole page.
 */
export async function recordPostReadOutcomes(
  ctx: MutationCtx,
  { observedAt, found, missing }: Infer<typeof postReadOutcomes>,
): Promise<Infer<typeof confirmedRemoval>[]> {
  const clear = {
    missingSinceAt: undefined,
    missingReadCount: undefined,
    missingLastReadAt: undefined,
  };
  for (const postId of found) {
    const post = await ctx.db.get("posts", postId);
    if (post?.missingSinceAt !== undefined) await ctx.db.patch("posts", postId, clear);
  }
  const removals: Infer<typeof confirmedRemoval>[] = [];
  for (const { postId, reason } of missing) {
    const post = await ctx.db.get("posts", postId);
    if (!post || post.removedAt !== undefined) continue;
    // X knows the post but will not show it to us, so it is not gone.
    if (reason === "not_authorized") {
      if (post.missingSinceAt !== undefined) await ctx.db.patch("posts", postId, clear);
      continue;
    }
    // Every other reason is our own bad request or an unexplained omission,
    // neither of which says anything about whether the post still exists.
    if (reason !== "not_found") continue;
    const lastRead = post.missingLastReadAt;
    if (lastRead !== undefined && observedAt - lastRead < ABSENCE_READ_GAP_MS) continue;
    const missingSinceAt = post.missingSinceAt ?? observedAt;
    const missingReadCount = (post.missingReadCount ?? 0) + 1;
    await ctx.db.patch("posts", postId, {
      missingSinceAt,
      missingReadCount,
      missingLastReadAt: observedAt,
    });
    if (missingReadCount >= REMOVAL_CONFIRMING_READS)
      removals.push({ postId, removedAt: missingSinceAt });
  }
  return removals;
}

export const postRemovalEvidence = v.object({
  postId: v.id("posts"),
  removedAt: v.number(),
  sourceKey: v.string(),
  /**
   * Only record the removal while the post is still absent from this time on.
   * Callers that decided in an earlier mutation pass it, so a read that found
   * the post in between cancels the removal instead of being overruled by it.
   */
  requireAbsenceSinceAt: v.optional(v.number()),
});

/** Records an established removal time, never inferred merely from a failed X request. */
export async function recordPostRemoval(
  ctx: MutationCtx,
  args: Infer<typeof postRemovalEvidence>,
): Promise<Doc<"posts">> {
  const { post, submission, assignment } = await requirePostContext(ctx, args.postId);
  const sourceKey = requireNonBlank(args.sourceKey, "sourceKey", 512);
  if (post.removedAt === undefined && args.requireAbsenceSinceAt !== undefined) {
    const stillAbsent =
      post.missingSinceAt === args.requireAbsenceSinceAt &&
      (post.missingReadCount ?? 0) >= REMOVAL_CONFIRMING_READS;
    if (!stillAbsent) return post;
  }
  if (post.removedAt !== undefined) {
    if (post.removedAt !== args.removedAt || post.removalSourceKey !== sourceKey) {
      throw apiError("conflict", { reason: "post_removal_conflict" });
    }
  } else if (
    !Number.isSafeInteger(args.removedAt) ||
    args.removedAt < 0 ||
    args.removedAt > Date.now()
  ) {
    throw apiError("invalid_state", { reason: "post_removal_invalid" });
  }
  const patch = { removedAt: args.removedAt, removalSourceKey: sourceKey };
  if (post.removedAt === undefined) await ctx.db.patch("posts", args.postId, patch);
  const earnings = await getDeliverableEarnings(ctx, assignment._id, submission.deliverableId);
  if (earnings !== null && earnings.postId === args.postId) {
    const cutoffChanged = earnings.cutoffAt === undefined || args.removedAt < earnings.cutoffAt;
    if (cutoffChanged) {
      await ctx.db.patch("deliverableEarnings", earnings._id, {
        cutoffAt: args.removedAt,
        cutoffReason: "removed",
      });
    }
    // A delayed removal can exclude the decline that originally caused the hold.
    // Recheck retries too, so a cutoff recorded before this check can be reconciled.
    const holdCleared = await clearMetricRegressionHold(
      ctx,
      earnings,
      Math.min(
        earnings.endsAt,
        earnings.cutoffAt ?? Infinity,
        args.removedAt,
        assignment.cancelledAt ?? Infinity,
      ),
    );
    if (cutoffChanged || holdCleared) await bringForwardEarningsSchedule(ctx, earnings._id);
  }
  return { ...post, ...patch };
}
