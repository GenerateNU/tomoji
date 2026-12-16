"use node";

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalAction, env } from "./_generated/server";
import { submitTranscription, getTranscription, type Transcription } from "./lib/ai/assemblyAi";
import { readTranscriptionConfig } from "./lib/ai/aiProvider";
import { transcriptionEnabled } from "./lib/ai/transcriptionPolicy";
import { transcriptionStepFailure, transcriptionFailure } from "./lib/ai/providerStep";
import { completedTranscription } from "./lib/ai/validation";
import { createMediaS3Client, readMediaConfig } from "./lib/s3";
import { apiError } from "./lib/errors";

const args = { transcriptId: v.id("mediaTranscripts") };
const submitResult = v.union(
  v.object({ ok: v.literal(true), jobId: v.string() }),
  transcriptionStepFailure,
);
const pollResult = v.union(
  v.object({
    ok: v.literal(true),
    transcription: v.union(
      completedTranscription,
      v.object({ id: v.string(), status: v.literal("queued") }),
      v.object({ id: v.string(), status: v.literal("processing") }),
      v.object({ id: v.string(), status: v.literal("error") }),
    ),
  }),
  transcriptionStepFailure,
);
const disabled = { ok: false, reason: "disabled", retryable: false, retryAfterMs: 0 } as const;
const providerVideoUrlTtlSeconds = 60 * 60;

/** An upload is served to the provider through a short-lived signed URL; X serves its own. */
async function resolveVideoUrl(
  source: { kind: "upload"; key: string } | { kind: "xPost"; url: string },
): Promise<string> {
  if (source.kind === "xPost") return source.url;
  const s3 = readMediaConfig(env);
  return await getSignedUrl(
    createMediaS3Client(s3),
    new GetObjectCommand({ Bucket: s3.bucket, Key: source.key }),
    { expiresIn: providerVideoUrlTtlSeconds },
  );
}

/** Time-dependent checks live in actions, not cached queries. */
async function requireWorkerInput(
  ctx: ActionCtx,
  input: { transcriptId: Id<"mediaTranscripts"> },
): Promise<Doc<"mediaTranscripts">> {
  const transcript = await ctx.runQuery(internal.mediaTranscriptsInternal.input, input);
  if (transcript.deadlineAt !== undefined && Date.now() >= transcript.deadlineAt)
    throw apiError("invalid_state", { reason: "transcription_timeout" });
  return transcript;
}

/** Submits one fresh, authorized private video; a prior dispatch is never submitted again. */
export const submit = internalAction({
  args,
  returns: submitResult,
  handler: async (ctx, input): Promise<Infer<typeof submitResult>> => {
    if (!transcriptionEnabled(env)) return disabled;
    try {
      const config = readTranscriptionConfig(env);
      const transcript = await requireWorkerInput(ctx, input);
      if (transcript.jobId) return { ok: true, jobId: transcript.jobId };
      const url = await resolveVideoUrl(
        await ctx.runQuery(internal.mediaTranscriptsInternal.video, input),
      );
      if (!(await ctx.runMutation(internal.mediaTranscriptsInternal.reserve, input)))
        return { ok: false, reason: "ambiguous_submission", retryable: false, retryAfterMs: 0 };
      const jobId = await submitTranscription(config.assemblyAiKey, url);
      await ctx.runMutation(internal.mediaTranscriptsInternal.recordJob, { ...input, jobId });
      return { ok: true, jobId };
    } catch (error) {
      return transcriptionFailure(error);
    }
  },
});

/** Polls an existing job once; durable workflow steps own waiting and retry bounds. */
export const poll = internalAction({
  args,
  returns: pollResult,
  handler: async (ctx, input): Promise<Infer<typeof pollResult>> => {
    if (!transcriptionEnabled(env)) return disabled;
    try {
      const transcript = await requireWorkerInput(ctx, input);
      if (!transcript.jobId)
        throw apiError("invalid_state", { reason: "transcription_job_missing" });
      const transcription: Transcription = await getTranscription(
        readTranscriptionConfig(env).assemblyAiKey,
        transcript.jobId,
      );
      return { ok: true, transcription };
    } catch (error) {
      return transcriptionFailure(error);
    }
  },
});
