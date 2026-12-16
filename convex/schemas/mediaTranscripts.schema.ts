import { defineTable } from "convex/server";
import { v } from "convex/values";
import { completedTranscription } from "../lib/ai/validation";
import { transcriptionFailureReason } from "../lib/ai/providerStep";

/** Every reason a transcript can end in is also an AI review failure reason. */
export const mediaTranscriptFailureReason = transcriptionFailureReason;

/**
 * One transcript per video, recorded once and read by every consumer: AI review
 * evidence, and matching a published post against the approved file. The row
 * records what the provider observed and applies no review policy, so a video
 * AI review rejects is still fingerprinted.
 *
 * Exactly one source is set. An upload is an immutable object this deployment
 * owns; a published post is read from a URL X gave us for that post's video.
 */
export const mediaTranscriptsTable = defineTable({
  mediaId: v.optional(v.id("mediaUploads")),
  xPostId: v.optional(v.string()),
  sourceUrl: v.optional(v.string()),
  status: v.union(
    v.literal("pending"),
    v.literal("transcribing"),
    v.literal("completed"),
    v.literal("failed"),
  ),
  workflowId: v.optional(v.string()),
  deadlineAt: v.optional(v.number()),
  dispatchStartedAt: v.optional(v.number()),
  jobId: v.optional(v.string()),
  transcription: v.optional(completedTranscription),
  startedAt: v.optional(v.number()),
  finishedAt: v.optional(v.number()),
  failureReason: v.optional(mediaTranscriptFailureReason),
})
  .index("by_mediaId", ["mediaId"])
  .index("by_xPostId", ["xPostId"]);
