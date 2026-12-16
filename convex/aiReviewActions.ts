"use node";

import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalAction, env } from "./_generated/server";
import { evaluateTranscript } from "./lib/ai/jev";
import { readAiReviewConfig } from "./lib/ai/aiProvider";
import { providerStepFailure, providerFailure } from "./lib/ai/providerStep";
import { aiReviewResult } from "./lib/ai/validation";
import { apiError } from "./lib/errors";

const args = { attemptId: v.id("aiReviewAttempts") };
const evaluateResult = v.union(
  v.object({ ok: v.literal(true), result: aiReviewResult }),
  providerStepFailure,
);
const disabled = { ok: false, reason: "disabled", retryable: false, retryAfterMs: 0 } as const;

/** Time-dependent checks live in actions, not cached queries. */
async function requireWorkerInput(
  ctx: ActionCtx,
  input: { attemptId: Id<"aiReviewAttempts"> },
): Promise<Doc<"aiReviewAttempts">> {
  const attempt = await ctx.runQuery(internal.aiReviewInternal.input, input);
  if (attempt.deadlineAt !== undefined && Date.now() >= attempt.deadlineAt)
    throw apiError("invalid_state", { reason: "ai_review_timeout" });
  return attempt;
}

/** Evaluates persisted evidence against the exact criteria and brief snapshot. */
export const evaluate = internalAction({
  args,
  returns: evaluateResult,
  handler: async (ctx, input): Promise<Infer<typeof evaluateResult>> => {
    if (env.AI_REVIEW_ENABLED !== "true") return disabled;
    try {
      const attempt = await requireWorkerInput(ctx, input);
      if (attempt.mediaId && !attempt.transcription)
        throw apiError("invalid_state", { reason: "transcription_missing" });
      const result = await evaluateTranscript(
        readAiReviewConfig(env).jevKey,
        attempt.transcription?.text ?? "",
        attempt.criteria,
        attempt.context,
        attempt.caption,
      );
      return { ok: true, result };
    } catch (error) {
      return providerFailure(error, "review_failed");
    }
  },
});
