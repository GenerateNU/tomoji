import { internal } from "../_generated/api";
import { aiReviewWorkflow } from "../lib/ai/workflow";
import type { Infer } from "convex/values";
import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import type { completedTranscription } from "../lib/ai/validation";
import { TRANSCRIPTION_TIMEOUT_MS } from "../lib/ai/transcriptionPolicy";
import type { mediaTranscriptFailureReason } from "../schemas/mediaTranscripts.schema";

export type MediaTranscriptFailureReason = Infer<typeof mediaTranscriptFailureReason>;

/**
 * A finished video-submission object, which is immutable once committed. The
 * transcript belongs to the file rather than to any one submission, so no
 * assignment or submission lifecycle is consulted here.
 */
export async function requireTranscribableVideo(
  ctx: QueryCtx | MutationCtx,
  mediaId: Id<"mediaUploads">,
): Promise<Doc<"mediaUploads">> {
  const upload = await ctx.db.get("mediaUploads", mediaId);
  if (!upload || upload.kind !== "video-submission")
    throw apiError("not_found", { resource: "video" });
  if (upload.status !== "complete" || !upload.permanentKey?.startsWith("media/video-submission/"))
    throw apiError("invalid_state", { reason: "video_not_complete" });
  return upload;
}

export async function getMediaTranscript(
  ctx: QueryCtx | MutationCtx,
  mediaId: Id<"mediaUploads">,
): Promise<Doc<"mediaTranscripts"> | null> {
  return await ctx.db
    .query("mediaTranscripts")
    .withIndex("by_mediaId", (q) => q.eq("mediaId", mediaId))
    .unique();
}

export async function getXPostTranscript(
  ctx: QueryCtx | MutationCtx,
  xPostId: string,
): Promise<Doc<"mediaTranscripts"> | null> {
  return await ctx.db
    .query("mediaTranscripts")
    .withIndex("by_xPostId", (q) => q.eq("xPostId", xPostId))
    .unique();
}

/**
 * X serves a post's video from its own media host. The URL is stored and later
 * handed to a transcription provider, so nothing else is ever accepted.
 */
export function requireXMediaUrl(url: string): string {
  if (!/^https:\/\/[a-z0-9-]+\.twimg\.com\//.test(url))
    throw apiError("invalid_state", { reason: "x_media_url_invalid" });
  return url;
}

/** Starts at most one transcription per published post; later callers adopt its row. */
export async function ensureXPostTranscript(
  ctx: MutationCtx,
  xPostId: string,
  sourceUrl: string,
): Promise<Id<"mediaTranscripts">> {
  const existing = await getXPostTranscript(ctx, xPostId);
  if (existing) return existing._id;
  return await startMediaTranscript(ctx, {
    xPostId,
    sourceUrl: requireXMediaUrl(sourceUrl),
    status: "pending",
  });
}

/** Starts at most one transcription per video; later callers adopt the first one's row. */
export async function ensureMediaTranscript(
  ctx: MutationCtx,
  mediaId: Id<"mediaUploads">,
): Promise<Id<"mediaTranscripts">> {
  await requireTranscribableVideo(ctx, mediaId);
  const existing = await getMediaTranscript(ctx, mediaId);
  if (existing) return existing._id;
  return await startMediaTranscript(ctx, { mediaId, status: "pending" });
}

/** Inserts a prepared row and enqueues the one workflow that will fill it in. */
async function startMediaTranscript(
  ctx: MutationCtx,
  row: Omit<WithoutSystemFields<Doc<"mediaTranscripts">>, "status"> & { status: "pending" },
): Promise<Id<"mediaTranscripts">> {
  const transcriptId = await ctx.db.insert("mediaTranscripts", row);
  const deadlineAt = Date.now() + TRANSCRIPTION_TIMEOUT_MS;
  const workflowId = await aiReviewWorkflow.start(
    ctx,
    internal.mediaTranscripts.run,
    { transcriptId },
    {
      startAsync: true,
      onComplete: internal.mediaTranscriptsInternal.onComplete,
      context: { transcriptId },
    },
  );
  await ctx.db.patch("mediaTranscripts", transcriptId, { workflowId, deadlineAt });
  // Also releases the row if execution stops before the completion callback can run.
  await ctx.scheduler.runAt(deadlineAt, internal.mediaTranscriptsInternal.expire, { transcriptId });
  return transcriptId;
}

/** Every write rechecks the guards that let this video be transcribed at all. */
async function requireCurrentMediaTranscript(
  ctx: QueryCtx | MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
  status: Doc<"mediaTranscripts">["status"],
): Promise<Doc<"mediaTranscripts">> {
  const transcript = await ctx.db.get("mediaTranscripts", transcriptId);
  if (!transcript) throw apiError("not_found", { resource: "mediaTranscript" });
  if (transcript.status !== status)
    throw apiError("invalid_state", { reason: "media_transcript_stale" });
  if (transcript.mediaId) await requireTranscribableVideo(ctx, transcript.mediaId);
  return transcript;
}

/** Claims a prepared row exactly once before any provider submission. */
export async function claimMediaTranscript(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
): Promise<Doc<"mediaTranscripts">> {
  const transcript = await requireCurrentMediaTranscript(ctx, transcriptId, "pending");
  const patch = { status: "transcribing", startedAt: Date.now() } as const;
  await ctx.db.patch("mediaTranscripts", transcriptId, patch);
  return { ...transcript, ...patch };
}

/** Reserves one external POST; a crash after dispatch is ambiguous, never a reason to bill twice. */
export async function reserveMediaTranscriptDispatch(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
): Promise<boolean> {
  const transcript = await requireCurrentMediaTranscript(ctx, transcriptId, "transcribing");
  if (transcript.deadlineAt !== undefined && Date.now() >= transcript.deadlineAt)
    throw apiError("invalid_state", { reason: "transcription_timeout" });
  if (transcript.dispatchStartedAt !== undefined) return false;
  await ctx.db.patch("mediaTranscripts", transcriptId, { dispatchStartedAt: Date.now() });
  return true;
}

/** Persists the provider job ID without letting later responses replace it. */
export async function recordMediaTranscriptJob(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
  jobId: string,
): Promise<void> {
  const transcript = await requireCurrentMediaTranscript(ctx, transcriptId, "transcribing");
  if (!jobId.trim() || (transcript.jobId !== undefined && transcript.jobId !== jobId))
    throw apiError("invalid_state", { reason: "transcription_job_mismatch" });
  await ctx.db.patch("mediaTranscripts", transcriptId, { jobId });
}

/** Records what the provider observed. Duration and speech limits belong to each consumer. */
export async function completeMediaTranscript(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
  transcription: Infer<typeof completedTranscription>,
): Promise<void> {
  const transcript = await requireCurrentMediaTranscript(ctx, transcriptId, "transcribing");
  if (transcription.id !== transcript.jobId)
    throw apiError("invalid_state", { reason: "transcription_job_mismatch" });
  await ctx.db.patch("mediaTranscripts", transcriptId, {
    transcription,
    status: "completed",
    finishedAt: Date.now(),
  });
}

/** A terminal failure is safe to repeat, including after cancellation or a worker crash. */
export async function failMediaTranscript(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
  reason: MediaTranscriptFailureReason,
): Promise<void> {
  const transcript = await ctx.db.get("mediaTranscripts", transcriptId);
  if (!transcript || transcript.status === "completed" || transcript.status === "failed") return;
  await ctx.db.patch("mediaTranscripts", transcriptId, {
    status: "failed",
    failureReason: reason,
    finishedAt: Date.now(),
  });
}

/** Returns the current row for a worker without exposing transcripts publicly. */
export async function getMediaTranscriptInput(
  ctx: QueryCtx,
  transcriptId: Id<"mediaTranscripts">,
): Promise<Doc<"mediaTranscripts">> {
  return await requireCurrentMediaTranscript(ctx, transcriptId, "transcribing");
}

/** Resolves only the source this row's own guards already authorized. */
export async function getMediaTranscriptVideo(
  ctx: QueryCtx,
  transcriptId: Id<"mediaTranscripts">,
): Promise<{ kind: "upload"; key: string } | { kind: "xPost"; url: string }> {
  const transcript = await requireCurrentMediaTranscript(ctx, transcriptId, "transcribing");
  if (transcript.mediaId) {
    const media = await requireTranscribableVideo(ctx, transcript.mediaId);
    if (!media.permanentKey) throw apiError("invalid_state", { reason: "invalid_media_object" });
    return { kind: "upload", key: media.permanentKey };
  }
  if (!transcript.sourceUrl) throw apiError("invalid_state", { reason: "invalid_media_object" });
  return { kind: "xPost", url: requireXMediaUrl(transcript.sourceUrl) };
}

/** Releases a timed-out worker even if its workflow no longer makes progress. */
export async function expireMediaTranscript(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
): Promise<void> {
  const transcript = await ctx.db.get("mediaTranscripts", transcriptId);
  if (transcript?.deadlineAt !== undefined && Date.now() >= transcript.deadlineAt)
    await failMediaTranscript(ctx, transcriptId, "timeout");
}

/** A workflow completion callback may only close its own unfinished row. */
export async function completeMediaTranscriptWorkflow(
  ctx: MutationCtx,
  transcriptId: Id<"mediaTranscripts">,
  workflowId: string,
): Promise<void> {
  const transcript = await ctx.db.get("mediaTranscripts", transcriptId);
  if (transcript?.workflowId === workflowId)
    await failMediaTranscript(ctx, transcriptId, "transcription_failed");
}
