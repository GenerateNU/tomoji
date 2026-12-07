import type { WorkflowCtx } from "@convex-dev/workflow";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { aiReviewWorkflow } from "./lib/ai/workflow";
import {
  TRANSCRIPTION_MAX_POLLS,
  TRANSCRIPTION_POLL_INTERVAL_MS,
} from "./lib/ai/transcriptionPolicy";

/** Waits for both transcripts, cheapest check first, then decides in one mutation. */
export const run = aiReviewWorkflow
  .define({
    args: { verificationId: v.id("postVerifications") },
    returns: v.null(),
  })
  .handler(async (step, args): Promise<null> => {
    const approvedTranscriptId = await step.runMutation(
      internal.postVerificationsInternal.claim,
      args,
    );
    if (!(await awaitTranscript(step, args, approvedTranscriptId, "approved"))) return null;

    const duration = await step.runMutation(internal.postVerificationsInternal.checkDuration, args);
    // A duration mismatch is already a decision; no second transcription is bought.
    if (!duration.matched) return null;

    if (!(await awaitTranscript(step, args, duration.publishedTranscriptId, "published")))
      return null;
    await step.runMutation(internal.postVerificationsInternal.compare, args);
    return null;
  });

/** Polls one transcript row, failing the attempt rather than waiting forever. */
async function awaitTranscript(
  step: WorkflowCtx,
  args: { verificationId: Id<"postVerifications"> },
  transcriptId: Id<"mediaTranscripts">,
  source: "approved" | "published",
): Promise<boolean> {
  for (let i = 0; i < TRANSCRIPTION_MAX_POLLS; i++) {
    const progress = await step.runQuery(internal.mediaTranscriptsInternal.progress, {
      transcriptId,
    });
    if (progress.status === "failed") {
      await step.runMutation(internal.postVerificationsInternal.fail, {
        ...args,
        // Only the approved file can be missing a usable transcript for good.
        reason:
          source === "approved" && progress.failureReason === "disabled"
            ? "approved_video_not_transcribed"
            : (progress.failureReason ?? "transcription_failed"),
      });
      return false;
    }
    if (progress.status === "completed") return true;
    await step.sleep(TRANSCRIPTION_POLL_INTERVAL_MS);
  }
  await step.runMutation(internal.postVerificationsInternal.fail, { ...args, reason: "timeout" });
  return false;
}
