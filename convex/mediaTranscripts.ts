import { v } from "convex/values";
import { internal } from "./_generated/api";
import { aiReviewWorkflow } from "./lib/ai/workflow";
import {
  TRANSCRIPTION_MAX_POLLS,
  TRANSCRIPTION_MAX_RETRIES,
  TRANSCRIPTION_POLL_INTERVAL_MS,
} from "./lib/ai/transcriptionPolicy";

/** Transcribes one uploaded video exactly once, whatever later reads the result. */
export const run = aiReviewWorkflow
  .define({
    args: { transcriptId: v.id("mediaTranscripts") },
    returns: v.null(),
  })
  .handler(async (step, args): Promise<null> => {
    await step.runMutation(internal.mediaTranscriptsInternal.claim, args);
    // An external POST is never automatically retried, including after a process interruption.
    const submitted = await step.runAction(internal.mediaTranscriptsActions.submit, args, {
      retry: false,
    });
    if (!submitted.ok) {
      await step.runMutation(internal.mediaTranscriptsInternal.fail, {
        ...args,
        reason: submitted.reason,
      });
      return null;
    }
    let pollFailures = 0;
    for (let i = 0; i < TRANSCRIPTION_MAX_POLLS; i++) {
      const response = await step.runAction(internal.mediaTranscriptsActions.poll, args, {
        retry: false,
        runAfter: TRANSCRIPTION_POLL_INTERVAL_MS,
      });
      if (!response.ok) {
        pollFailures++;
        if (!response.retryable || pollFailures >= TRANSCRIPTION_MAX_RETRIES) {
          await step.runMutation(internal.mediaTranscriptsInternal.fail, {
            ...args,
            reason: response.reason,
          });
          return null;
        }
        await step.sleep(Math.max(response.retryAfterMs, 1000 * 2 ** pollFailures));
        continue;
      }
      const transcription = response.transcription;
      if (transcription.status === "queued" || transcription.status === "processing") continue;
      if (transcription.status === "error") {
        await step.runMutation(internal.mediaTranscriptsInternal.fail, {
          ...args,
          reason: "transcription_failed",
        });
        return null;
      }
      await step.runMutation(internal.mediaTranscriptsInternal.complete, {
        ...args,
        transcription,
      });
      return null;
    }
    await step.runMutation(internal.mediaTranscriptsInternal.fail, { ...args, reason: "timeout" });
    return null;
  });
