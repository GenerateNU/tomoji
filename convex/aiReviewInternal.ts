import { vWorkflowId, vResultValidator } from "@convex-dev/workflow";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { aiReviewFailureReason } from "./schemas/aiReviewAttempts.schema";
import schema from "./schema";
import { aiReviewResult } from "./lib/ai/validation";
import {
  expireAiReview,
  completeAiReviewWorkflow,
  claimAiReviewAttempt,
  adoptMediaTranscript,
  ensureAttemptTranscript,
  getAiReviewInput,
  markAiReviewForManualReview,
} from "./models/aiReviewAttempts";

import { finishAiReview } from "./models/submissions";

const attemptArgs = { attemptId: v.id("aiReviewAttempts") };

/** Claims a prepared attempt before provider work starts. */
export const claim = internalMutation({
  args: attemptArgs,
  returns: schema.doc("aiReviewAttempts"),
  handler: async (ctx, { attemptId }) => await claimAiReviewAttempt(ctx, attemptId),
});
/** Reads only eligible, current worker input; no client can request arbitrary provider URLs. */
export const input = internalQuery({
  args: attemptArgs,
  returns: schema.doc("aiReviewAttempts"),
  handler: async (ctx, { attemptId }) => await getAiReviewInput(ctx, attemptId),
});
/** Starts or joins the shared transcription for this attempt's video. */
export const ensureTranscript = internalMutation({
  args: attemptArgs,
  returns: v.id("mediaTranscripts"),
  handler: async (ctx, { attemptId }) => await ensureAttemptTranscript(ctx, attemptId),
});
/** Retains transcript evidence before evaluation. */
export const adoptTranscript = internalMutation({
  args: { ...attemptArgs, transcriptId: v.id("mediaTranscripts") },
  returns: v.null(),
  handler: async (ctx, { attemptId, transcriptId }) => {
    await adoptMediaTranscript(ctx, attemptId, transcriptId);
  },
});
/** Applies a validated AI result and any business decision atomically. */
export const finish = internalMutation({
  args: { ...attemptArgs, result: aiReviewResult },
  returns: v.null(),
  handler: async (ctx, { attemptId, result }) => {
    await finishAiReview(ctx, attemptId, result);
  },
});
/** Leaves a pending draft available to its company. */
export const fallback = internalMutation({
  args: { ...attemptArgs, reason: aiReviewFailureReason },
  returns: v.null(),
  handler: async (ctx, { attemptId, reason }) => {
    await markAiReviewForManualReview(ctx, attemptId, reason);
  },
});
/** Bounds wall-clock processing independently of workflow progress. */
export const expire = internalMutation({
  args: attemptArgs,
  returns: v.null(),
  handler: async (ctx, { attemptId }) => {
    await expireAiReview(ctx, attemptId);
  },
});
/** Handles crashes and cancellation without logging provider payloads or touching a final review. */
export const onComplete = internalMutation({
  args: { workflowId: vWorkflowId, result: vResultValidator, context: v.object(attemptArgs) },
  returns: v.null(),
  handler: async (ctx, { workflowId, context }) => {
    await completeAiReviewWorkflow(ctx, context.attemptId, workflowId);
  },
});
