import { defineTable } from "convex/server";
import { v } from "convex/values";
import { completedTranscription } from "../lib/ai/validation";
import { transcriptionFailureReason } from "../lib/ai/providerStep";

/** Every reason a transcript can end in is also an AI review failure reason. */
export const mediaTranscriptFailureReason = transcriptionFailureReason;

/**
 * One transcript per uploaded video, recorded once and read by every consumer:
 * AI review evidence and, later, matching the published post against the
 * approved file. The row records what the provider observed and applies no
 * review policy, so a video AI review rejects is still fingerprinted.
 */
export const mediaTranscriptsTable = defineTable({
  mediaId: v.id("mediaUploads"),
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
}).index("by_mediaId", ["mediaId"]);
