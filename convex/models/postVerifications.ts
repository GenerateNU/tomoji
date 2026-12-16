import { internal } from "../_generated/api";
import { aiReviewWorkflow } from "../lib/ai/workflow";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { TRANSCRIPTION_TIMEOUT_MS } from "../lib/ai/transcriptionPolicy";
import { compareTranscripts, durationsMatch } from "../lib/ai/transcriptMatch";
import { isPostCollectingAnalytics } from "../lib/metricCollection";
import { postVerificationMetrics } from "../schemas/postVerifications.schema";
import type {
  postVerificationFailureReason,
  postVerificationOutcome,
} from "../schemas/postVerifications.schema";
import { ensureMediaTranscript, ensureXPostTranscript } from "./mediaTranscripts";
import { verifyPost } from "./posts";

export type PostVerificationFailureReason = Infer<typeof postVerificationFailureReason>;

/** What one X read established about the published video before any transcription. */
export const publishedVideoEvidence = v.object({
  xPostId: v.string(),
  durationMs: v.number(),
  url: v.string(),
  postedAt: v.number(),
  initialMetrics: v.optional(postVerificationMetrics),
});

export async function getPostVerification(
  ctx: QueryCtx | MutationCtx,
  postId: Id<"posts">,
): Promise<Doc<"postVerifications"> | null> {
  return await ctx.db
    .query("postVerifications")
    .withIndex("by_postId", (q) => q.eq("postId", postId))
    .order("desc")
    .first();
}

/**
 * Starts at most one live attempt per post. A finished attempt is not retried:
 * its outcome already moved the post to verified or to a person's queue.
 */
export async function startPostVerification(
  ctx: MutationCtx,
  postId: Id<"posts">,
  mediaId: Id<"mediaUploads">,
  published: Infer<typeof publishedVideoEvidence>,
): Promise<Id<"postVerifications">> {
  const existing = await getPostVerification(ctx, postId);
  if (existing && existing.status !== "failed") return existing._id;
  const verificationId = await ctx.db.insert("postVerifications", {
    postId,
    mediaId,
    xPostId: published.xPostId,
    publishedDurationMs: published.durationMs,
    publishedVideoUrl: published.url,
    postedAt: published.postedAt,
    initialMetrics: published.initialMetrics,
    status: "pending",
  });
  const deadlineAt = Date.now() + TRANSCRIPTION_TIMEOUT_MS;
  const workflowId = await aiReviewWorkflow.start(
    ctx,
    internal.postVerification.run,
    { verificationId },
    {
      startAsync: true,
      onComplete: internal.postVerificationsInternal.onComplete,
      context: { verificationId },
    },
  );
  await ctx.db.patch("postVerifications", verificationId, { workflowId, deadlineAt });
  await ctx.db.patch("posts", postId, { videoCheck: "checking" });
  // Also releases the attempt if execution stops before the completion callback runs.
  await ctx.scheduler.runAt(deadlineAt, internal.postVerificationsInternal.expire, {
    verificationId,
  });
  return verificationId;
}

/** Every write rechecks that this attempt still describes the post's current link. */
async function requireCurrentPostVerification(
  ctx: QueryCtx | MutationCtx,
  verificationId: Id<"postVerifications">,
  status: Doc<"postVerifications">["status"],
): Promise<Doc<"postVerifications">> {
  const verification = await ctx.db.get("postVerifications", verificationId);
  if (!verification) throw apiError("not_found", { resource: "postVerification" });
  const post = await ctx.db.get("posts", verification.postId);
  const latest = await getPostVerification(ctx, verification.postId);
  if (
    verification.status !== status ||
    latest?._id !== verificationId ||
    !post?.isActive ||
    post.isVerified ||
    post.removedAt !== undefined
  )
    throw apiError("invalid_state", { reason: "post_verification_stale" });
  return verification;
}

/** Claims the attempt once and starts the approved file's transcript if it has none. */
export async function claimPostVerification(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
): Promise<Id<"mediaTranscripts">> {
  const verification = await requireCurrentPostVerification(ctx, verificationId, "pending");
  const approvedTranscriptId = await ensureMediaTranscript(ctx, verification.mediaId);
  await ctx.db.patch("postVerifications", verificationId, {
    status: "running",
    startedAt: Date.now(),
    approvedTranscriptId,
  });
  return approvedTranscriptId;
}

/**
 * Compares the two durations first. A published video seconds longer or shorter
 * than the approved file is a different video, so no transcription is bought.
 */
export async function checkPostVerificationDuration(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
): Promise<{ matched: false } | { matched: true; publishedTranscriptId: Id<"mediaTranscripts"> }> {
  const verification = await requireCurrentPostVerification(ctx, verificationId, "running");
  const approved = verification.approvedTranscriptId
    ? await ctx.db.get("mediaTranscripts", verification.approvedTranscriptId)
    : null;
  if (approved?.transcription === undefined)
    throw apiError("invalid_state", { reason: "approved_transcript_missing" });
  if (!durationsMatch(approved.transcription.durationSeconds, verification.publishedDurationMs)) {
    await applyPostVerificationOutcome(ctx, verificationId, "durationMismatch");
    return { matched: false };
  }
  const publishedTranscriptId = await ensureXPostTranscript(
    ctx,
    verification.xPostId,
    verification.publishedVideoUrl,
  );
  await ctx.db.patch("postVerifications", verificationId, { publishedTranscriptId });
  return { matched: true, publishedTranscriptId };
}

/** Compares what was said in each video and applies the decision in one transaction. */
export async function comparePostVerification(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
): Promise<void> {
  // A workflow retry must not re-verify the post or promote its old counts again.
  if ((await ctx.db.get("postVerifications", verificationId))?.status === "completed") return;
  const verification = await requireCurrentPostVerification(ctx, verificationId, "running");
  const approved = verification.approvedTranscriptId
    ? await ctx.db.get("mediaTranscripts", verification.approvedTranscriptId)
    : null;
  const published = verification.publishedTranscriptId
    ? await ctx.db.get("mediaTranscripts", verification.publishedTranscriptId)
    : null;
  if (approved?.transcription === undefined || published?.transcription === undefined)
    throw apiError("invalid_state", { reason: "approved_transcript_missing" });
  const { outcome, similarity } = compareTranscripts(
    approved.transcription.text,
    published.transcription.text,
  );
  await applyPostVerificationOutcome(
    ctx,
    verificationId,
    outcome === "match" ? "match" : outcome === "mismatch" ? "transcriptMismatch" : "uncertain",
    similarity,
  );
}

/**
 * The single place an outcome becomes a decision. A confident match verifies the
 * post; a confident mismatch tells the creator; anything else waits for a person,
 * which is also what every failure does.
 */
async function applyPostVerificationOutcome(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
  outcome: Infer<typeof postVerificationOutcome>,
  similarity?: number,
): Promise<void> {
  const verification = await requireCurrentPostVerification(ctx, verificationId, "running");
  await ctx.db.patch("postVerifications", verificationId, {
    status: "completed",
    outcome,
    finishedAt: Date.now(),
    ...(similarity === undefined ? {} : { similarity }),
  });
  await ctx.db.patch("posts", verification.postId, {
    videoCheck:
      outcome === "match" ? "match" : outcome === "uncertain" ? "manualReview" : "mismatch",
  });
  if (outcome === "match") {
    await verifyPost(ctx, verification.postId, { postedAt: verification.postedAt });
    await promoteVerifiedVideoCounts(ctx, verification);
  }
}

/**
 * A successful content match makes the earlier caption counts attributable to
 * this post. Keep their real clock in current totals only: they were not observed
 * at verification and cannot create post-verification history or an earnings baseline.
 */
async function promoteVerifiedVideoCounts(
  ctx: MutationCtx,
  verification: Doc<"postVerifications">,
): Promise<void> {
  const observed = verification.initialMetrics;
  if (observed === undefined) return;
  const post = await ctx.db.get("posts", verification.postId);
  if (post === null) return;
  const submission = await ctx.db.get("submissions", post.submissionId);
  const assignment = submission ? await ctx.db.get("assignments", submission.assignmentId) : null;
  const campaign = await ctx.db.get("campaigns", post.campaignId);
  if (!isPostCollectingAnalytics(post, assignment, campaign, Date.now())) return;

  const patch: Partial<Doc<"posts">> = {};
  if (
    observed.views !== undefined &&
    (post.viewsUpdatedAt === undefined || observed.observedAt > post.viewsUpdatedAt)
  ) {
    patch.views = observed.views;
    patch.viewsUpdatedAt = observed.observedAt;
  }
  const engagementUpdatedAt = { ...post.engagementUpdatedAt };
  for (const field of ["likes", "comments", "reposts", "quotes"] as const) {
    const value = observed[field];
    const currentTime = engagementUpdatedAt[field];
    if (value === undefined || (currentTime !== undefined && observed.observedAt <= currentTime))
      continue;
    patch[field] = value;
    engagementUpdatedAt[field] = observed.observedAt;
    patch.engagementUpdatedAt = engagementUpdatedAt;
  }
  if (Object.keys(patch).length > 0) await ctx.db.patch("posts", post._id, patch);
}

/** A terminal failure leaves the post for a person and is safe to repeat. */
export async function failPostVerification(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
  reason: PostVerificationFailureReason,
): Promise<void> {
  const verification = await ctx.db.get("postVerifications", verificationId);
  if (!verification || verification.status === "completed" || verification.status === "failed")
    return;
  await ctx.db.patch("postVerifications", verificationId, {
    status: "failed",
    failureReason: reason,
    finishedAt: Date.now(),
  });
  const post = await ctx.db.get("posts", verification.postId);
  if (post?.isActive && !post.isVerified)
    await ctx.db.patch("posts", verification.postId, { videoCheck: "manualReview" });
}

/** Releases a stopped attempt even if its workflow no longer makes progress. */
export async function expirePostVerification(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
): Promise<void> {
  const verification = await ctx.db.get("postVerifications", verificationId);
  if (verification?.deadlineAt !== undefined && Date.now() >= verification.deadlineAt)
    await failPostVerification(ctx, verificationId, "timeout");
}

/** A workflow completion callback may only close its own unfinished attempt. */
export async function completePostVerificationWorkflow(
  ctx: MutationCtx,
  verificationId: Id<"postVerifications">,
  workflowId: string,
): Promise<void> {
  const verification = await ctx.db.get("postVerifications", verificationId);
  if (verification?.workflowId === workflowId)
    await failPostVerification(ctx, verificationId, "transcription_failed");
}
