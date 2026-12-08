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

// These tests drive real workflows and poll for them with `vi.waitUntil`, whose
// budget below is longer than Vitest's 5s default. Without this the test is
// killed before its own wait can finish, and a loaded machine reports a bare
// "Test timed out" instead of what the workflow was stuck on.
vi.setConfig({ testTimeout: 20_000 });

const APPROVED_SPEECH = "Try Driftwood. Your first deploy is live in under a minute.";
const XPOST_ID = "2114490773043388518";
const POST_URL = `https://x.com/driftwood_dev/status/${XPOST_ID}`;
const CAPTION = "Driftwood #ad";
const transcriptUrl = "https://api.assemblyai.com/v2/transcript";
const COUNTS = { views: 1_250, likes: 38, comments: 3, reposts: 7, quotes: 1 };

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
              public_metrics: {
                impression_count: COUNTS.views,
                like_count: COUNTS.likes,
                reply_count: COUNTS.comments,
                repost_count: COUNTS.reposts,
                quote_count: COUNTS.quotes,
              },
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
      creatorId: assignment!.creatorId,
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
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({
    isVerified: true,
    captionCheck: "match",
    videoCheck: "match",
    earningsTimingUnknown: true,
  });
  for (const field of Object.keys(COUNTS)) expect(post).not.toHaveProperty(field);
});

test("a matching video retains the caption reading as current counts at its original time", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  await t.run((ctx) => ctx.db.patch("posts", postId, { earningsTrackingVersion: 1 }));
  stubProviders();
  const observedAt = Date.now();

  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  const pendingPost = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(pendingPost?.isVerified).toBe(false);
  for (const field of Object.keys(COUNTS)) expect(pendingPost).not.toHaveProperty(field);

  vi.setSystemTime(observedAt + 60_000);
  const verification = await settleVerification(t, postId);
  expect(verification).toMatchObject({ outcome: "match" });
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({
    isVerified: true,
    ...COUNTS,
    viewsUpdatedAt: observedAt,
    engagementUpdatedAt: {
      likes: observedAt,
      comments: observedAt,
      reposts: observedAt,
      quotes: observedAt,
    },
  });
  expect(post!.firstVerifiedAt).toBeGreaterThan(observedAt);
  // A prior caption reading is neither a new verification-time observation nor
  // a post-verification earnings baseline.
  expect(await t.run((ctx) => ctx.db.query("postMetricSnapshots").take(2))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("postViewSnapshots").take(2))).toMatchObject([
    { postId, observedAt, views: COUNTS.views },
  ]);
  const listAt = (now: number) =>
    t.query(internal.posts.listEarning, { now, paginationOpts: { numItems: 10, cursor: null } });
  expect(await listAt(post!.firstVerifiedAt! + 32 * 86_400_000)).toMatchObject({
    page: [{ postId }],
  });
  expect(await listAt(post!.firstVerifiedAt! + 32 * 86_400_000 + 1)).toMatchObject({ page: [] });
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith("https://api.x.com/")),
  ).toHaveLength(1);
  await t.mutation(internal.postVerificationsInternal.compare, {
    verificationId: verification._id,
  });
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toEqual(post);
});

test("a video match keeps newer and same-time counters while promoting older counters", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  const firstVerifiedAt = Date.now() - 86_400_000;
  await t.run((ctx) => ctx.db.patch("posts", postId, { firstVerifiedAt }));
  stubProviders();
  const observedAt = Date.now();
  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });

  const newerAt = observedAt + 60_000;
  vi.setSystemTime(newerAt);
  await t.run((ctx) =>
    ctx.db.patch("posts", postId, {
      views: 1_300,
      viewsUpdatedAt: newerAt,
      likes: 40,
      comments: 4,
      reposts: 2,
      engagementUpdatedAt: { likes: newerAt, comments: observedAt, reposts: firstVerifiedAt },
    }),
  );
  expect(await settleVerification(t, postId)).toMatchObject({ outcome: "match" });
  expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
    isVerified: true,
    firstVerifiedAt,
    views: 1_300,
    viewsUpdatedAt: newerAt,
    likes: 40,
    comments: 4,
    reposts: COUNTS.reposts,
    quotes: COUNTS.quotes,
    engagementUpdatedAt: {
      likes: newerAt,
      comments: observedAt,
      reposts: observedAt,
      quotes: observedAt,
    },
  });
});

test("a video match cannot restart an expired collection window or promote its counts", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  const firstVerifiedAt = Date.now() - 33 * 86_400_000;
  await t.run((ctx) => ctx.db.patch("posts", postId, { firstVerifiedAt }));
  stubProviders();

  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  expect(await settleVerification(t, postId)).toMatchObject({ outcome: "match" });
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({ isVerified: true, firstVerifiedAt });
  for (const field of Object.keys(COUNTS)) expect(post).not.toHaveProperty(field);
  expect(await t.run((ctx) => ctx.db.query("postMetricSnapshots").take(1))).toEqual([]);
});

test("a failed verification cannot promote retained caption counts", async () => {
  const t = convexTest(schema, modules);
  workflowTest.register(t);
  const { fixture, postId } = await seedVideoPost(t);
  await t.run((ctx) => ctx.db.patch("posts", postId, { earningsTrackingVersion: 1 }));
  stubProviders();
  await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
  const verification = await t.run((ctx) =>
    ctx.db
      .query("postVerifications")
      .withIndex("by_postId", (q) => q.eq("postId", postId))
      .unique(),
  );
  expect(verification).toMatchObject({ initialMetrics: { ...COUNTS, observedAt: Date.now() } });
  await t.mutation(internal.postVerificationsInternal.fail, {
    verificationId: verification!._id,
    reason: "timeout",
  });
  await expect(
    t.mutation(internal.postVerificationsInternal.compare, {
      verificationId: verification!._id,
    }),
  ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_verification_stale" } });
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({ isVerified: false, videoCheck: "manualReview" });
  for (const field of Object.keys(COUNTS)) expect(post).not.toHaveProperty(field);
  expect(await t.run((ctx) => ctx.db.query("postMetricSnapshots").take(1))).toEqual([]);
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
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({
    isVerified: false,
    videoCheck: "mismatch",
  });
  for (const field of Object.keys(COUNTS)) expect(post).not.toHaveProperty(field);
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
  const post = await t.run((ctx) => ctx.db.get("posts", postId));
  expect(post).toMatchObject({
    isVerified: false,
    videoCheck: "mismatch",
  });
  for (const field of Object.keys(COUNTS)) expect(post).not.toHaveProperty(field);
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
