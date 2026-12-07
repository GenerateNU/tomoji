import { defineTable } from "convex/server";
import { v } from "convex/values";
import { postMetricCounters } from "./postMetricSnapshots.schema";

/** The actual caption-check reading, retained until the video can be attributed. */
export const postVerificationMetrics = postMetricCounters.extend({ observedAt: v.number() });

export const postVerificationFailureReason = v.union(
  v.literal("transcription_failed"),
  v.literal("ambiguous_submission"),
  v.literal("disabled"),
  v.literal("timeout"),
  // The approved file predates fingerprinting, so there is nothing to match against.
  v.literal("approved_video_not_transcribed"),
);

export const postVerificationOutcome = v.union(
  v.literal("match"),
  v.literal("durationMismatch"),
  v.literal("transcriptMismatch"),
  // Close enough to be the same video, not close enough to verify without a person.
  v.literal("uncertain"),
);

/**
 * One attempt to prove a published X post carries the video that was approved.
 * Operational data stays separate from the post's verification status, the same
 * way AI review attempts stay separate from a submission's status.
 */
export const postVerificationsTable = defineTable({
  postId: v.id("posts"),
  mediaId: v.id("mediaUploads"),
  // The live version of the post at the time of the check, which may be an edit
  // of the id the creator pasted.
  xPostId: v.string(),
  publishedDurationMs: v.number(),
  publishedVideoUrl: v.string(),
  status: v.union(
    v.literal("pending"),
    v.literal("running"),
    v.literal("completed"),
    v.literal("failed"),
  ),
  outcome: v.optional(postVerificationOutcome),
  similarity: v.optional(v.number()),
  approvedTranscriptId: v.optional(v.id("mediaTranscripts")),
  publishedTranscriptId: v.optional(v.id("mediaTranscripts")),
  workflowId: v.optional(v.string()),
  deadlineAt: v.optional(v.number()),
  postedAt: v.number(),
  initialMetrics: v.optional(postVerificationMetrics),
  startedAt: v.optional(v.number()),
  finishedAt: v.optional(v.number()),
  failureReason: v.optional(postVerificationFailureReason),
}).index("by_postId", ["postId"]);
