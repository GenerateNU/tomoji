import { v } from "convex/values";
import { internal } from "./_generated/api";
import { aiReviewWorkflow } from "./lib/ai/workflow";
import { AI_REVIEW_MAX_DURATION_SECONDS, AI_REVIEW_MAX_RETRIES } from "./lib/ai/reviewPolicy";
import {
  TRANSCRIPTION_MAX_POLLS,
  TRANSCRIPTION_POLL_INTERVAL_MS,
} from "./lib/ai/transcriptionPolicy";

/** Runs durable provider steps, preserving the transcript across bounded evaluation retries. */
export const run = aiReviewWorkflow
  .define({
    args: { attemptId: v.id("aiReviewAttempts") },
    returns: v.null(),
  })
  .handler(async (step, args): Promise<null> => {
    const attempt = await step.runMutation(internal.aiReviewInternal.claim, args);
    if (attempt.mediaId) {
      // The video is transcribed once, by whichever consumer asks for it first.
      const transcriptId = await step.runMutation(internal.aiReviewInternal.ensureTranscript, args);
      let ready = false;
      for (let i = 0; i < TRANSCRIPTION_MAX_POLLS; i++) {
        const progress = await step.runQuery(internal.mediaTranscriptsInternal.progress, {
          transcriptId,
        });
        if (progress.status === "failed") {
          await step.runMutation(internal.aiReviewInternal.fallback, {
            ...args,
            reason: progress.failureReason ?? "transcription_failed",
          });
          return null;
        }
        if (progress.status !== "completed") {
          await step.sleep(TRANSCRIPTION_POLL_INTERVAL_MS);
          continue;
        }
        // Review limits are applied here, so the stored transcript stays a plain observation.
        if (
          (progress.durationSeconds ?? 0) > AI_REVIEW_MAX_DURATION_SECONDS ||
          (progress.hasSpeech === false && !attempt.caption)
        ) {
          await step.runMutation(internal.aiReviewInternal.fallback, {
            ...args,
            reason:
              (progress.durationSeconds ?? 0) > AI_REVIEW_MAX_DURATION_SECONDS
                ? "duration_exceeded"
                : "no_speech",
          });
          return null;
        }
        await step.runMutation(internal.aiReviewInternal.adoptTranscript, {
          ...args,
          transcriptId,
        });
        ready = true;
        break;
      }
      if (!ready) {
        await step.runMutation(internal.aiReviewInternal.fallback, { ...args, reason: "timeout" });
        return null;
      }
    }
    for (let i = 0; i < AI_REVIEW_MAX_RETRIES; i++) {
      const response = await step.runAction(internal.aiReviewActions.evaluate, args, {
        retry: false,
      });
      if (response.ok) {
        await step.runMutation(internal.aiReviewInternal.finish, {
          ...args,
          result: response.result,
        });
        return null;
      }
      if (!response.retryable || i === AI_REVIEW_MAX_RETRIES - 1) {
        await step.runMutation(internal.aiReviewInternal.fallback, {
          ...args,
          reason: response.reason,
        });
        return null;
      }
      await step.sleep(Math.max(response.retryAfterMs, 1000 * 2 ** (i + 1)));
    }
    return null;
  });
