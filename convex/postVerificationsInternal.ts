import { vWorkflowId, vResultValidator } from "@convex-dev/workflow";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { postVerificationFailureReason } from "./schemas/postVerifications.schema";
import {
  checkPostVerificationDuration,
  claimPostVerification,
  comparePostVerification,
  completePostVerificationWorkflow,
  expirePostVerification,
  failPostVerification,
} from "./models/postVerifications";

const verificationArgs = { verificationId: v.id("postVerifications") };

/** Claims the attempt and names the approved file's transcript to wait for. */
export const claim = internalMutation({
  args: verificationArgs,
  returns: v.id("mediaTranscripts"),
  handler: async (ctx, { verificationId }) => await claimPostVerification(ctx, verificationId),
});
/** Rejects a different video before buying a second transcription. */
export const checkDuration = internalMutation({
  args: verificationArgs,
  returns: v.union(
    v.object({ matched: v.literal(false) }),
    v.object({ matched: v.literal(true), publishedTranscriptId: v.id("mediaTranscripts") }),
  ),
  handler: async (ctx, { verificationId }) =>
    await checkPostVerificationDuration(ctx, verificationId),
});
/** Compares both transcripts and applies the decision atomically. */
export const compare = internalMutation({
  args: verificationArgs,
  returns: v.null(),
  handler: async (ctx, { verificationId }) => {
    await comparePostVerification(ctx, verificationId);
  },
});
/** Leaves the post for a person to verify. */
export const fail = internalMutation({
  args: { ...verificationArgs, reason: postVerificationFailureReason },
  returns: v.null(),
  handler: async (ctx, { verificationId, reason }) => {
    await failPostVerification(ctx, verificationId, reason);
  },
});
/** Bounds wall-clock processing independently of workflow progress. */
export const expire = internalMutation({
  args: verificationArgs,
  returns: v.null(),
  handler: async (ctx, { verificationId }) => {
    await expirePostVerification(ctx, verificationId);
  },
});
/** Handles crashes and cancellation without touching a finished attempt. */
export const onComplete = internalMutation({
  args: {
    workflowId: vWorkflowId,
    result: vResultValidator,
    context: v.object(verificationArgs),
  },
  returns: v.null(),
  handler: async (ctx, { workflowId, context }) => {
    await completePostVerificationWorkflow(ctx, context.verificationId, workflowId);
  },
});
