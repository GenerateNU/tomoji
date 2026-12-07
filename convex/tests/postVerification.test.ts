/// <reference types="vite/client" />
import workflowTest from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import {
  type TestConvex,
  assemblyTranscriptResponse,
  seedAssignmentFixture,
  seedSubmissionVideo,
  submissionArgs,
} from "./helpers";

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn().mockResolvedValue("https://private-video.example/signed"),
}));
const modules = import.meta.glob("../**/*.ts");

const APPROVED_SPEECH = "Try Driftwood. Your first deploy is live in under a minute.";
const XPOST_ID = "2114490773043388518";
const POST_URL = `https://x.com/driftwood_dev/status/${XPOST_ID}`;
const CAPTION = "Driftwood #ad";
const transcriptUrl = "https://api.assemblyai.com/v2/transcript";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "true");
  vi.stubEnv("AI_REVIEW_ENABLED", "false");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "assembly-test");
  vi.stubEnv("S3_MEDIA_BUCKET", "test-media");
  vi.stubEnv("S3_MEDIA_REGION", "us-east-1");
  vi.stubEnv("X_BEARER_TOKEN", "fixture-token");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** One X post carrying one video, plus AssemblyAI answering for both transcriptions. */
function stubProviders(options: { durationMs?: number; publishedSpeech?: string } = {}) {
  const { durationMs = 2_000, publishedSpeech = APPROVED_SPEECH } = options;
  let submitted = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: unknown) => {
      const href = String(url);
      if (href.startsWith("https://api.x.com/2/tweets/"))
        return Promise.resolve(
          Response.json({
            data: {
              id: XPOST_ID,
              text: CAPTION,
              author_id: "100",
              created_at: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
              attachments: { media_keys: ["7_1"] },
            },
            includes: {
              media: [
                {
                  media_key: "7_1",
                  type: "video",
                  duration_ms: durationMs,
                  variants: [
                    {
                      bit_rate: 256_000,
                      content_type: "video/mp4",
                      url: "https://video.twimg.com/lo.mp4",
                    },
                  ],
                },
              ],
            },
          }),
        );
      if (href === transcriptUrl)
        return Promise.resolve(Response.json({ id: `job-${++submitted}` }));
      // The approved file is transcribed first, so job-1 is the draft and job-2 the published post.
      const id = href.split("/").at(-1);
      return Promise.resolve(
        assemblyTranscriptResponse({
          id,
          text: id === "job-1" ? APPROVED_SPEECH : publishedSpeech,
          audio_duration: 2,
        }),
      );
    }),
  );
}

/** An approved video draft with a saved published link, ready to be checked. */
async function seedVideoPost(t: TestConvex) {
  const fixture = await seedAssignmentFixture(t);
  const mediaId = await seedSubmissionVideo(t, fixture);
  const postId = await t.run(async (ctx) => {
    await ctx.db.insert("xAccounts", {
      creatorId: fixture.creatorId,
      xUserId: "100",
      username: "driftwood_dev",
      displayName: "Driftwood",
      linkedAt: Date.now(),
      updatedAt: Date.now(),
      status: "connected",
    });
    const submissionId = await ctx.db.insert("submissions", {
      ...submissionArgs({
        assignmentId: fixture.assignmentId,
        deliverableId: fixture.deliverableId,
        mediaId,
      }),
      caption: CAPTION,
      usesAiReview: false,
      status: "approved",
      reviewerType: "companyUser",
      reviewedBy: fixture.membership._id,
      reviewedAt: Date.now(),
    });
    const assignment = await ctx.db.get("assignments", fixture.assignmentId);
    return await ctx.db.insert("posts", {
      submissionId,
      campaignId: assignment!.campaignId,
      url: POST_URL,
      xPostId: XPOST_ID,
      isActive: true,
      isVerified: false,
    });
  });
  return { fixture, postId, mediaId };
}

/** Drives both transcription workflows and the verification that waits on them. */
async function settleVerification(t: TestConvex, postId: Id<"posts">) {
  return await vi.waitUntil(
    async () => {
      await t.finishInProgressScheduledFunctions();
      const verification = await t.run((ctx) =>
        ctx.db
          .query("postVerifications")
          .withIndex("by_postId", (q) => q.eq("postId", postId))
          .unique(),
      );
      if (verification?.status === "completed" || verification?.status === "failed")
        return verification;
      await vi.advanceTimersByTimeAsync(1000);
      return false;
    },
    { interval: 1, timeout: 10_000 },
  );
}

test("the published video matching the approved file verifies the post", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  stubProviders();

  expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
    status: "checkingVideo",
  });
  expect(await settleVerification(t, postId)).toMatchObject({
    status: "completed",
    outcome: "match",
  });
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    isVerified: true,
    captionCheck: "match",
    videoCheck: "match",
  });
});

test("a video verified after campaign closure gets its own earnings and collection window", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  await t.run(async (ctx) => {
    const post = await ctx.db.get("posts", postId);
    await ctx.db.patch("posts", postId, { earningsTrackingVersion: 1 });
    await ctx.db.patch("campaigns", post!.campaignId, {
      status: "closed",
      closedAt: Date.now() - 10 * 86_400_000,
    });
  });
  stubProviders();

  expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
    status: "checkingVideo",
  });
  expect(await settleVerification(t, postId)).toMatchObject({ outcome: "match" });
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({ isVerified: true, firstVerifiedAt: expect.any(Number) });
  const firstVerifiedAt = post!.firstVerifiedAt!;
  expect(await t.run((ctx) => ctx.db.query("deliverableEarnings").take(1))).toMatchObject([
    { postId, startedAt: firstVerifiedAt, endsAt: firstVerifiedAt + 30 * 86_400_000 },
  ]);
  const listAt = (now: number) =>
    t.query(internal.posts.listEarning, { now, paginationOpts: { numItems: 10, cursor: null } });
  expect(await listAt(firstVerifiedAt + 32 * 86_400_000)).toMatchObject({ page: [{ postId }] });
  expect(await listAt(firstVerifiedAt + 32 * 86_400_000 + 1)).toMatchObject({ page: [] });
});

test("a different video is rejected on duration without buying a transcription", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  stubProviders({ durationMs: 45_000 });

  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  expect(await settleVerification(t, postId)).toMatchObject({
    status: "completed",
    outcome: "durationMismatch",
  });
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    isVerified: false,
    videoCheck: "mismatch",
  });
  // Only the approved file was transcribed; the published post never was.
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === transcriptUrl)).toHaveLength(
    1,
  );
});

test("a same-length video saying something else is a transcript mismatch", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  stubProviders({
    publishedSpeech:
      "Welcome back to the channel, today we are reviewing three mechanical keyboards and switches.",
  });

  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  expect(await settleVerification(t, postId)).toMatchObject({
    status: "completed",
    outcome: "transcriptMismatch",
  });
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    isVerified: false,
    videoCheck: "mismatch",
  });
});

test("each video is transcribed once even though two workflows want it", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  stubProviders();

  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  await settleVerification(t, postId);
  expect(await t.run((ctx) => ctx.db.query("mediaTranscripts").collect())).toHaveLength(2);
  expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === transcriptUrl)).toHaveLength(
    2,
  );
});
