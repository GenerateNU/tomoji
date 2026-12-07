import { ConvexError, v, type Infer } from "convex/values";

/** Every way a transcription step can end badly; evaluation adds one more. */
export const transcriptionFailureReason = v.union(
  v.literal("transcription_failed"),
  v.literal("ambiguous_submission"),
  v.literal("disabled"),
  v.literal("timeout"),
);
const stepFailureFields = {
  ok: v.literal(false),
  retryable: v.boolean(),
  retryAfterMs: v.number(),
} as const;
export const transcriptionStepFailure = v.object({
  ...stepFailureFields,
  reason: transcriptionFailureReason,
});
export const providerStepFailure = v.object({
  ...stepFailureFields,
  reason: v.union(transcriptionFailureReason, v.literal("review_failed")),
});
export type ProviderStepFailure = Infer<typeof providerStepFailure>;
export type TranscriptionStepFailure = Infer<typeof transcriptionStepFailure>;

/** A transcription step cannot fail for an evaluation reason, so its type says so. */
export function transcriptionFailure(error: unknown): TranscriptionStepFailure {
  const failure = providerFailure(error, "transcription_failed");
  return failure.reason === "review_failed"
    ? { ...failure, reason: "transcription_failed" }
    : { ...failure, reason: failure.reason };
}

/** Converts provider exceptions to redacted durable state; unknown errors never trigger paid retries. */
export function providerFailure(
  error: unknown,
  reason: "transcription_failed" | "review_failed",
): ProviderStepFailure {
  const data =
    error instanceof ConvexError && typeof error.data === "object" && error.data !== null
      ? (error.data as Record<string, unknown>)
      : {};
  let failureReason: ProviderStepFailure["reason"] = reason;
  if (data.requestMayHaveSucceeded === true) failureReason = "ambiguous_submission";
  else if (data.reason === "ai_review_timeout" || data.reason === "transcription_timeout")
    failureReason = "timeout";
  return {
    ok: false,
    reason: failureReason,
    retryable: data.retryable === true && data.requestMayHaveSucceeded !== true,
    retryAfterMs:
      typeof data.retryAfterMs === "number" && Number.isFinite(data.retryAfterMs)
        ? Math.max(0, data.retryAfterMs)
        : 0,
  };
}
