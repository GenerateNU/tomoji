/// <reference types="vite/client" />
import workflowTest from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import schema from "../../schema";
import {
  claimMediaTranscript,
  completeMediaTranscript,
  completeMediaTranscriptWorkflow,
  ensureMediaTranscript,
  expireMediaTranscript,
  failMediaTranscript,
  getMediaTranscript,
  recordMediaTranscriptJob,
  reserveMediaTranscriptDispatch,
} from "../../models/mediaTranscripts";
import {
  aiTranscriptionArgs,
  expectApiError,
  seedAssignmentFixture,
  seedSubmissionVideo,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
afterEach(() => vi.useRealTimers());

/** Drives a row to the state a worker reaches just before the provider answers. */
async function seedTranscribingRow(t: ReturnType<typeof convexTest>) {
  const fixture = await seedAssignmentFixture(t);
  const transcriptId = await t.run(async (ctx) => {
    const id = await ensureMediaTranscript(ctx, fixture.mediaId);
    await claimMediaTranscript(ctx, id);
    return id;
  });
  return { fixture, transcriptId };
}

test("one video is transcribed once, however many consumers ask", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const fixture = await seedAssignmentFixture(t);
  const first = await t.run((ctx) => ensureMediaTranscript(ctx, fixture.mediaId));
  expect(await t.run((ctx) => ensureMediaTranscript(ctx, fixture.mediaId))).toBe(first);
  expect(await t.run((ctx) => ctx.db.query("mediaTranscripts").collect())).toHaveLength(1);
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", first))).toMatchObject({
    mediaId: fixture.mediaId,
    status: "pending",
    workflowId: expect.any(String),
  });
});

test("an unfinished upload is never sent to the provider", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const fixture = await seedAssignmentFixture(t);
  const pendingMediaId = await seedSubmissionVideo(t, fixture, {
    status: "pending",
    permanentKey: undefined,
  });
  await expectApiError(
    () => t.run((ctx) => ensureMediaTranscript(ctx, pendingMediaId)),
    "invalid_state",
    "video_not_complete",
  );
});

test("claiming a row twice is refused", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await expectApiError(
    () => t.run((ctx) => claimMediaTranscript(ctx, transcriptId)),
    "invalid_state",
    "media_transcript_stale",
  );
});

test("a dispatched transcription cannot be submitted twice", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  expect(await t.run((ctx) => reserveMediaTranscriptDispatch(ctx, transcriptId))).toBe(true);
  expect(await t.run((ctx) => reserveMediaTranscriptDispatch(ctx, transcriptId))).toBe(false);
});

test("recording the same job ID is idempotent but replacing it is refused", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run((ctx) => recordMediaTranscriptJob(ctx, transcriptId, "job-1"));
  await t.run((ctx) => recordMediaTranscriptJob(ctx, transcriptId, "job-1"));
  await expectApiError(
    () => t.run((ctx) => recordMediaTranscriptJob(ctx, transcriptId, "job-2")),
    "invalid_state",
    "transcription_job_mismatch",
  );
});

test("a transcript from another job is refused", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run((ctx) => recordMediaTranscriptJob(ctx, transcriptId, "job-1"));
  await expectApiError(
    () =>
      t.run((ctx) =>
        completeMediaTranscript(ctx, transcriptId, aiTranscriptionArgs({ id: "job-2" })),
      ),
    "invalid_state",
    "transcription_job_mismatch",
  );
});

test("records what the provider observed without applying review limits", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run(async (ctx) => {
    await recordMediaTranscriptJob(ctx, transcriptId, "job-1");
    // Far past the AI review duration limit, and silent: still a usable fingerprint.
    await completeMediaTranscript(
      ctx,
      transcriptId,
      aiTranscriptionArgs({ text: "", words: [], durationSeconds: 3600 }),
    );
  });
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId))).toMatchObject({
    status: "completed",
    transcription: { text: "", durationSeconds: 3600 },
    finishedAt: expect.any(Number),
  });
});

test("a completed transcript survives a late failure and a stale workflow callback", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run(async (ctx) => {
    await recordMediaTranscriptJob(ctx, transcriptId, "job-1");
    await completeMediaTranscript(ctx, transcriptId, aiTranscriptionArgs());
    await failMediaTranscript(ctx, transcriptId, "timeout");
  });
  const stored = await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId));
  expect(stored).toMatchObject({ status: "completed" });
  expect(stored).not.toHaveProperty("failureReason");
  await t.run((ctx) =>
    completeMediaTranscriptWorkflow(ctx, transcriptId, stored?.workflowId ?? ""),
  );
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId))).toMatchObject({
    status: "completed",
  });
});

test("the first failure reason is the one that sticks", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run(async (ctx) => {
    await failMediaTranscript(ctx, transcriptId, "ambiguous_submission");
    await failMediaTranscript(ctx, transcriptId, "transcription_failed");
  });
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId))).toMatchObject({
    status: "failed",
    failureReason: "ambiguous_submission",
  });
});

test("the deadline releases a stopped worker only once it has passed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { transcriptId } = await seedTranscribingRow(t);
  await t.run((ctx) => expireMediaTranscript(ctx, transcriptId));
  expect((await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId)))?.status).toBe(
    "transcribing",
  );
  const deadlineAt = (await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId)))
    ?.deadlineAt;
  vi.setSystemTime((deadlineAt ?? 0) + 1);
  await t.run((ctx) => expireMediaTranscript(ctx, transcriptId));
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", transcriptId))).toMatchObject({
    status: "failed",
    failureReason: "timeout",
  });
  await expectApiError(
    () => t.run((ctx) => recordMediaTranscriptJob(ctx, transcriptId, "late-job")),
    "invalid_state",
    "media_transcript_stale",
  );
});

test("a stale workflow callback cannot close the current row", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture } = await seedTranscribingRow(t);
  const transcript = await t.run((ctx) => getMediaTranscript(ctx, fixture.mediaId));
  await t.run((ctx) => completeMediaTranscriptWorkflow(ctx, transcript!._id, "old-workflow"));
  expect((await t.run((ctx) => ctx.db.get("mediaTranscripts", transcript!._id)))?.status).toBe(
    "transcribing",
  );
  await t.run((ctx) =>
    completeMediaTranscriptWorkflow(ctx, transcript!._id, transcript?.workflowId ?? ""),
  );
  expect(await t.run((ctx) => ctx.db.get("mediaTranscripts", transcript!._id))).toMatchObject({
    status: "failed",
    failureReason: "transcription_failed",
  });
});
