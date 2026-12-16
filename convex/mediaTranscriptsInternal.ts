import { vWorkflowId, vResultValidator } from "@convex-dev/workflow";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { mediaTranscriptFailureReason } from "./schemas/mediaTranscripts.schema";
import schema from "./schema";
import { completedTranscription } from "./lib/ai/validation";
import {
  claimMediaTranscript,
  completeMediaTranscript,
  completeMediaTranscriptWorkflow,
  expireMediaTranscript,
  failMediaTranscript,
  getMediaTranscriptInput,
  getMediaTranscriptVideo,
  recordMediaTranscriptJob,
  reserveMediaTranscriptDispatch,
} from "./models/mediaTranscripts";

const transcriptArgs = { transcriptId: v.id("mediaTranscripts") };

/** Claims a prepared row before provider work starts. */
export const claim = internalMutation({
  args: transcriptArgs,
  returns: schema.doc("mediaTranscripts"),
  handler: async (ctx, { transcriptId }) => await claimMediaTranscript(ctx, transcriptId),
});
/** Reads only eligible, current worker input; no client can request arbitrary provider URLs. */
export const input = internalQuery({
  args: transcriptArgs,
  returns: schema.doc("mediaTranscripts"),
  handler: async (ctx, { transcriptId }) => await getMediaTranscriptInput(ctx, transcriptId),
});
/** Authorizes and reserves the sole billed transcription dispatch. */
export const reserve = internalMutation({
  args: transcriptArgs,
  returns: v.boolean(),
  handler: async (ctx, { transcriptId }) => await reserveMediaTranscriptDispatch(ctx, transcriptId),
});
/** Retains the job before any polling step. */
export const recordJob = internalMutation({
  args: { ...transcriptArgs, jobId: v.string() },
  returns: v.null(),
  handler: async (ctx, { transcriptId, jobId }) => {
    await recordMediaTranscriptJob(ctx, transcriptId, jobId);
  },
});
/** Records the provider's observation; consumers apply their own limits to it. */
export const complete = internalMutation({
  args: { ...transcriptArgs, transcription: completedTranscription },
  returns: v.null(),
  handler: async (ctx, { transcriptId, transcription }) => {
    await completeMediaTranscript(ctx, transcriptId, transcription);
  },
});
/** Ends the row so waiting consumers stop polling. */
export const fail = internalMutation({
  args: { ...transcriptArgs, reason: mediaTranscriptFailureReason },
  returns: v.null(),
  handler: async (ctx, { transcriptId, reason }) => {
    await failMediaTranscript(ctx, transcriptId, reason);
  },
});
/** Bounds wall-clock processing independently of workflow progress. */
export const expire = internalMutation({
  args: transcriptArgs,
  returns: v.null(),
  handler: async (ctx, { transcriptId }) => {
    await expireMediaTranscript(ctx, transcriptId);
  },
});
/** Handles crashes and cancellation without logging provider payloads. */
export const onComplete = internalMutation({
  args: { workflowId: vWorkflowId, result: vResultValidator, context: v.object(transcriptArgs) },
  returns: v.null(),
  handler: async (ctx, { workflowId, context }) => {
    await completeMediaTranscriptWorkflow(ctx, context.transcriptId, workflowId);
  },
});
/** Resolves a worker's source after this row's own completeness checks. */
export const video = internalQuery({
  args: transcriptArgs,
  returns: v.union(
    v.object({ kind: v.literal("upload"), key: v.string() }),
    v.object({ kind: v.literal("xPost"), url: v.string() }),
  ),
  handler: async (ctx, { transcriptId }) => await getMediaTranscriptVideo(ctx, transcriptId),
});

/**
 * Summarizes progress for a waiting consumer. Deliberately omits the transcript
 * itself, which would otherwise be journaled into every polling workflow step.
 */
export const progress = internalQuery({
  args: transcriptArgs,
  returns: v.object({
    status: v.union(
      v.literal("pending"),
      v.literal("transcribing"),
      v.literal("completed"),
      v.literal("failed"),
    ),
    failureReason: v.optional(mediaTranscriptFailureReason),
    durationSeconds: v.optional(v.number()),
    hasSpeech: v.optional(v.boolean()),
  }),
  handler: async (ctx, { transcriptId }) => {
    const transcript = await ctx.db.get("mediaTranscripts", transcriptId);
    if (!transcript)
      return { status: "failed" as const, failureReason: "transcription_failed" as const };
    const { transcription } = transcript;
    return {
      status: transcript.status,
      ...(transcript.failureReason === undefined
        ? {}
        : { failureReason: transcript.failureReason }),
      ...(transcription === undefined
        ? {}
        : {
            durationSeconds: transcription.durationSeconds,
            hasSpeech: transcription.text.trim().length > 0,
          }),
    };
  },
});
