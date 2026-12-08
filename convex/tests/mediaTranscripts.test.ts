/// <reference types="vite/client" />
import workflowTest from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { createSubmission } from "../models/submissions";
import { getMediaTranscript } from "../models/mediaTranscripts";
import {
  type TestConvex,
  assemblyTranscriptResponse,
  jevReviewResponse,
  seedAiReviewFixture,
  seedAssignmentFixture,
  submissionArgs,
} from "./helpers";

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn().mockResolvedValue("https://private-video.example/signed"),
}));
const modules = import.meta.glob("../**/*.ts");

// These tests drive real workflows and poll for them with `vi.waitUntil`, whose
// budget below is longer than Vitest's 5s default. Without this the test is
// killed before its own wait can finish, and a loaded machine reports a bare
// "Test timed out" instead of what the workflow was stuck on.
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("AI_REVIEW_ENABLED", "false");
  vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "true");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "assembly-test");
  vi.stubEnv("TYPESAFE_API_KEY", "jev-test");
  vi.stubEnv("S3_MEDIA_BUCKET", "test-media");
  vi.stubEnv("S3_MEDIA_REGION", "us-east-1");
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const metAnswers = {
  criterion_0: {
    type: "choice",
    choice: "met",
    confidence: 0.9,
    probabilities: { met: 0.95, not_met: 0.03, uncertain: 0.02 },
  },
};
const transcriptUrl = "https://api.assemblyai.com/v2/transcript";

/** Routes by URL, since the review and transcription workflows interleave. */
function mockProviders(transcript: () => Response, review: () => Response) {
  vi.mocked(fetch).mockImplementation((url) =>
    Promise.resolve(
      String(url).startsWith(transcriptUrl)
        ? String(url) === transcriptUrl
          ? Response.json({ id: "job-1" })
          : transcript()
        : review(),
    ),
  );
}

/** Advances the workflow without skipping past its timeout while an action is still running. */
async function settleTranscript(t: TestConvex, mediaId: Id<"mediaUploads">) {
  return await vi.waitUntil(
    async () => {
      await t.finishInProgressScheduledFunctions();
      const transcript = await t.run((ctx) => getMediaTranscript(ctx, mediaId));
      if (transcript?.status === "completed" || transcript?.status === "failed") return transcript;
      await vi.advanceTimersByTimeAsync(1000);
      return false;
    },
    { interval: 1, timeout: 10_000 },
  );
}

test("a submitted video is transcribed on a brief that never reaches AI review", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const fixture = await seedAssignmentFixture(t);
  vi.mocked(fetch)
    .mockResolvedValueOnce(Response.json({ id: "job-1" }))
    .mockResolvedValueOnce(assemblyTranscriptResponse({ id: "job-1" }));

  await t.run((ctx) => createSubmission(ctx, fixture.creatorId, submissionArgs(fixture)));

  expect(await settleTranscript(t, fixture.mediaId)).toMatchObject({
    status: "completed",
    jobId: "job-1",
    transcription: { text: "Try Driftwood.", durationSeconds: 2 },
  });
  expect(await t.run((ctx) => ctx.db.query("aiReviewAttempts").collect())).toHaveLength(0);
});

test("the flag off leaves a manual-review submission untouched", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "false");
  const fixture = await seedAssignmentFixture(t);

  await t.run((ctx) => createSubmission(ctx, fixture.creatorId, submissionArgs(fixture)));

  expect(await t.run((ctx) => ctx.db.query("mediaTranscripts").collect())).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

test("AI review reads the transcript the submission already started, paying once", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  vi.stubEnv("AI_REVIEW_ENABLED", "true");
  mockProviders(
    () => assemblyTranscriptResponse({ id: "job-1" }),
    () => jevReviewResponse({ answers: metAnswers }),
  );
  const fixture = await seedAiReviewFixture(t);
  await settleTranscript(t, fixture.mediaId);

  const attempt = await vi.waitUntil(
    async () => {
      await t.finishInProgressScheduledFunctions();
      const current = await t.run((ctx) => ctx.db.get("aiReviewAttempts", fixture.attempt._id));
      if (current?.status === "completed" || current?.status === "manualReview") return current;
      await vi.advanceTimersByTimeAsync(1000);
      return false;
    },
    { interval: 1, timeout: 10_000 },
  );

  expect(attempt).toMatchObject({
    status: "completed",
    transcription: { id: "job-1", text: "Try Driftwood." },
  });
  expect(await t.run((ctx) => ctx.db.query("mediaTranscripts").collect())).toHaveLength(1);
  // The one billed POST belongs to the transcription workflow, not to the review.
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === transcriptUrl)).toHaveLength(
    1,
  );
});

test("a failed transcription sends the draft to a human instead of stalling the review", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  vi.stubEnv("AI_REVIEW_ENABLED", "true");
  mockProviders(
    () => assemblyTranscriptResponse({ id: "job-1", status: "error" }),
    () => jevReviewResponse({ answers: metAnswers }),
  );
  const fixture = await seedAiReviewFixture(t);

  expect(await settleTranscript(t, fixture.mediaId)).toMatchObject({
    status: "failed",
    failureReason: "transcription_failed",
  });
  const attempt = await vi.waitUntil(
    async () => {
      await t.finishInProgressScheduledFunctions();
      const current = await t.run((ctx) => ctx.db.get("aiReviewAttempts", fixture.attempt._id));
      if (current?.status === "manualReview") return current;
      await vi.advanceTimersByTimeAsync(1000);
      return false;
    },
    { interval: 1, timeout: 10_000 },
  );
  expect(attempt).toMatchObject({ failureReason: "transcription_failed" });
  expect(await t.run((ctx) => ctx.db.get("submissions", fixture.submissionId))).toMatchObject({
    status: "pending",
  });
});
