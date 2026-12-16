/// <reference types="vite/client" />
import workflowTest from "@convex-dev/workflow/test";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { deactivateUser } from "../models/users";
import schema from "../schema";
import {
  expectApiError,
  seedCampaign,
  seedOneSubmission,
  seedOperator,
  seedUser,
  seedWrongOrgCaller,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

const POST_URL = "https://x.com/driftwood_dev/status/1843000000000000001";

/** Seeds an approved submission and the creator's post on it. */
async function seedPost(t: TestConvex) {
  const { fixture, submissionId } = await seedOneSubmission(t, "approved");
  const postId = await fixture.asCreator.mutation(api.posts.create, {
    submissionId,
    url: POST_URL,
  });
  return { fixture, submissionId, postId };
}

describe("posts.create", () => {
  test("records the calling creator's post", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);

    const post = await t.run(async (ctx) => await ctx.db.get("posts", postId));

    expect(post).toMatchObject({ url: POST_URL, isVerified: false });
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { submissionId } = await seedOneSubmission(t, "approved");
    await expectApiError(
      () => t.mutation(api.posts.create, { submissionId, url: POST_URL }),
      "not_authenticated",
    );
  });

  test("rejects a company user", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    await expectApiError(
      () => fixture.asCompany.mutation(api.posts.create, { submissionId, url: POST_URL }),
      "forbidden",
    );
  });

  test("rejects an operator", async () => {
    const t = convexTest(schema, modules);
    const { submissionId } = await seedOneSubmission(t, "approved");
    const asOperator = await seedOperator(t, "operator");
    await expectApiError(
      () => asOperator.mutation(api.posts.create, { submissionId, url: POST_URL }),
      "forbidden",
    );
  });

  test("rejects a deactivated creator", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    await t.run(async (ctx) => await deactivateUser(ctx, "fixture-creator"));
    await expectApiError(
      () => fixture.asCreator.mutation(api.posts.create, { submissionId, url: POST_URL }),
      "account_deactivated",
    );
  });

  test("does not let a creator set verification or metrics", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    const args = { submissionId, url: POST_URL, isVerified: true, views: 1_000_000 };
    await expect(fixture.asCreator.mutation(api.posts.create, args)).rejects.toThrow(
      "Unexpected field",
    );
  });
});

describe("posts.get", () => {
  test("returns the post to its creator, the owning company, and an operator", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    const asOperator = await seedOperator(t, "operator");

    for (const caller of [fixture.asCreator, fixture.asCompany, asOperator]) {
      const post = await caller.query(api.posts.get, { postId });
      expect(post._id).toBe(postId);
    }
  });

  test("conceals the post from another creator and another company", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const asOtherCreator = await seedUser(t, { subject: "other_creator" });
    const asOtherCompany = await seedUser(t, {
      subject: "other_company",
      org: { id: "org_other" },
    });

    for (const caller of [asOtherCreator, asOtherCompany]) {
      await expectApiError(() => caller.query(api.posts.get, { postId }), "not_found");
    }
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    await expectApiError(() => t.query(api.posts.get, { postId }), "not_authenticated");
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(() => asWrongOrg.query(api.posts.get, { postId }), "forbidden");
  });
});

describe("posts.list", () => {
  const firstPage = { numItems: 10, cursor: null };

  test("lists an assignment's post for its creator and its company", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);

    for (const caller of [fixture.asCreator, fixture.asCompany]) {
      const result = await caller.query(api.posts.list, {
        assignmentId: fixture.assignmentId,
        paginationOpts: firstPage,
      });
      expect(result.page.map((post) => post._id)).toEqual([postId]);
    }
  });

  test("lists a campaign's posts for the owning company", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    const campaignId = await t.run(
      async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
    );

    const result = await fixture.asCompany.query(api.posts.list, {
      campaignId,
      paginationOpts: firstPage,
    });

    expect(result.page.map((post) => post._id)).toEqual([postId]);
  });

  test("refuses a creator listing a campaign", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedPost(t);
    const campaignId = await t.run(
      async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
    );

    await expectApiError(
      () => fixture.asCreator.query(api.posts.list, { campaignId, paginationOpts: firstPage }),
      "forbidden",
    );
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedPost(t);
    await expectApiError(
      () =>
        t.query(api.posts.list, {
          assignmentId: fixture.assignmentId,
          paginationOpts: firstPage,
        }),
      "not_authenticated",
    );
  });

  test("rejects a forged organization claim", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedPost(t);
    const asWrongOrg = await seedWrongOrgCaller(t);
    await expectApiError(
      () =>
        asWrongOrg.query(api.posts.list, {
          assignmentId: fixture.assignmentId,
          paginationOpts: firstPage,
        }),
      "forbidden",
    );
  });
});

const NEW_URL = "https://x.com/driftwood_dev/status/1843000000000000009";

describe("posts.replace", () => {
  test("lets the creator replace the link with a new active post", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);

    const post = await fixture.asCreator.mutation(api.posts.replace, { postId, url: NEW_URL });

    expect(post).toMatchObject({ url: NEW_URL, isActive: true });
    expect(post._id).not.toBe(postId);
  });

  test("rejects the owning company", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    await expectApiError(
      () => fixture.asCompany.mutation(api.posts.replace, { postId, url: NEW_URL }),
      "forbidden",
    );
  });

  test("conceals the post from another creator", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const asOtherCreator = await seedUser(t, { subject: "other_creator" });
    await expectApiError(
      () => asOtherCreator.mutation(api.posts.replace, { postId, url: NEW_URL }),
      "not_found",
    );
  });

  test("does not let a creator verify through replace", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    const args = { postId, url: NEW_URL, isVerified: true };
    await expect(fixture.asCreator.mutation(api.posts.replace, args)).rejects.toThrow(
      "Unexpected field `isVerified`",
    );
  });
});

describe("posts.verify", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const PUBLISHED_AT = new Date("2026-03-04T10:00:00.000Z").getTime();

  /** Answers the single-post lookup the verify action makes. */
  function stubPublished(fields: Record<string, unknown> = {}) {
    vi.stubEnv("X_BEARER_TOKEN", "fixture-token");
    const lookup = vi.fn().mockResolvedValue(
      Response.json({
        data: {
          id: POST_URL.split("/").at(-1),
          text: "Shipped it",
          author_id: "100",
          created_at: new Date(PUBLISHED_AT).toISOString(),
          ...fields,
        },
      }),
    );
    vi.stubGlobal("fetch", lookup);
    return lookup;
  }

  test("takes the publish time from X rather than from the caller", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const asOperator = await seedOperator(t, "operator");
    stubPublished();

    const post = await asOperator.action(api.posts.verify, { postId });

    expect(post).toMatchObject({ isVerified: true, postedAt: PUBLISHED_AT });
  });

  test("lets the owning company verify, and stores the reading as day-zero counts", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    stubPublished({
      public_metrics: { impression_count: 900, like_count: 12, reply_count: 3, quote_count: 1 },
    });

    const post = await fixture.asCompany.action(api.posts.verify, { postId });

    expect(post).toMatchObject({
      isVerified: true,
      views: 900,
      likes: 12,
      comments: 3,
      quotes: 1,
    });
  });

  test("hides the post from another company", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const { asCompany: rival } = await seedCampaign(t, { subject: "rival", orgId: "org_rival" });
    const lookup = stubPublished();

    await expectApiError(() => rival.action(api.posts.verify, { postId }), "not_found");
    // Authorization comes before the billed lookup.
    expect(lookup).not.toHaveBeenCalled();
  });

  test("refuses the creator, who would be confirming their own payout", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    const lookup = stubPublished();

    await expectApiError(() => fixture.asCreator.action(api.posts.verify, { postId }), "forbidden");
    expect(lookup).not.toHaveBeenCalled();
  });

  test("refuses a second verification", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const asOperator = await seedOperator(t, "operator");
    stubPublished();
    await asOperator.action(api.posts.verify, { postId });

    await expectApiError(
      () => asOperator.action(api.posts.verify, { postId }),
      "invalid_state",
      "post_already_verified",
    );
  });

  test("rejects a signed-out caller", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    stubPublished();

    await expectApiError(() => t.action(api.posts.verify, { postId }), "not_authenticated");
  });
});

describe("posts.unverify", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  /** Verifies the post without going through X, so unverify is tested on its own. */
  async function seedVerifiedPost(t: TestConvex) {
    const seeded = await seedPost(t);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", seeded.postId, { isVerified: true, postedAt: Date.now() });
    });
    return seeded;
  }

  test("lets an operator unverify a verified post", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedVerifiedPost(t);
    const asOperator = await seedOperator(t, "operator");

    const post = await asOperator.mutation(api.posts.unverify, { postId });

    expect(post.isVerified).toBe(false);
  });

  test("lets the owning company undo its own verification", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedVerifiedPost(t);

    const post = await fixture.asCompany.mutation(api.posts.unverify, { postId });

    expect(post.isVerified).toBe(false);
  });

  test("hides the post from another company", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedVerifiedPost(t);
    const { asCompany: rival } = await seedCampaign(t, { subject: "rival", orgId: "org_rival" });

    await expectApiError(() => rival.mutation(api.posts.unverify, { postId }), "not_found");
  });

  test("refuses the creator", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedVerifiedPost(t);

    await expectApiError(
      () => fixture.asCreator.mutation(api.posts.unverify, { postId }),
      "forbidden",
    );
  });
});

describe("posts.updateViews", () => {
  test("stores views for server-side callers", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);

    await t.run((ctx) =>
      ctx.db.patch("posts", postId, { isVerified: true, firstVerifiedAt: Date.now() - 60_000 }),
    );
    const post = await t.mutation(internal.posts.updateViews, { postId, views: 48_000 });

    expect(post).toMatchObject({ views: 48_000 });
  });
});

describe("posts.updateEngagement", () => {
  test("stores engagement counts for server-side callers", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const engagement = { likes: 120, comments: 14, reposts: 9, quotes: 3 };

    await t.run((ctx) =>
      ctx.db.patch("posts", postId, { isVerified: true, firstVerifiedAt: Date.now() - 60_000 }),
    );
    const post = await t.mutation(internal.posts.updateEngagement, { postId, ...engagement });

    expect(post).toMatchObject(engagement);
  });
});

describe("posts.checkCaption", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("compares the approved caption to long-form X text without calling Jev or verifying the post", async () => {
    const t = convexTest(schema, modules);
    const { postId, submissionId } = await seedPost(t);
    const asOperator = await seedOperator(t, "caption-operator");
    const longIntro = "Here is how we built the Driftwood demo. ".repeat(8);
    await t.run((ctx) =>
      ctx.db.patch("submissions", submissionId, {
        caption: `${longIntro}Café demo\r\n#ad https://example.com/launch`,
      }),
    );
    vi.stubEnv("X_BEARER_TOKEN", "x-test");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            id: "1843000000000000001",
            text: longIntro.slice(0, 280),
            note_post: {
              text: ` ${longIntro}Cafe\u0301 demo\n#ad https://t.co/launch https://t.co/video `,
              entities: {
                urls: [
                  { url: "https://t.co/launch", expanded_url: "https://example.com/launch" },
                  {
                    url: "https://t.co/video",
                    expanded_url: "https://x.com/driftwood_dev/status/1843000000000000001/video/1",
                    media_key: "7_video",
                  },
                ],
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          data: { id: "1843000000000000001", text: "Café demo" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    expect(await asOperator.action(api.posts.checkCaption, { postId })).toBe("match");
    expect(await asOperator.action(api.posts.checkCaption, { postId })).toBe("mismatch");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.x.com/2/tweets/1843000000000000001?post.fields=note_post,entities",
      expect.objectContaining({ headers: { Authorization: "Bearer x-test" } }),
    );
    expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({ isVerified: false });
  });

  test("matches an ordinary caption with a creator-authored link but rejects a changed destination", async () => {
    const t = convexTest(schema, modules);
    const { postId, submissionId } = await seedPost(t);
    const asOperator = await seedOperator(t, "caption-operator");
    await t.run((ctx) =>
      ctx.db.patch("submissions", submissionId, {
        caption: "Demo (https://example.com/demo). #ad",
      }),
    );
    vi.stubEnv("X_BEARER_TOKEN", "x-test");
    /** Models X supplying the same short URL for different test destinations. */
    function responseWithLink(expandedUrl: string) {
      return Response.json({
        data: {
          id: "1843000000000000001",
          text: "Demo (https://t.co/abc). #ad",
          entities: { urls: [{ url: "https://t.co/abc", expanded_url: expandedUrl }] },
        },
      });
    }
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(responseWithLink("https://example.com/demo"))
        .mockResolvedValueOnce(responseWithLink("https://example.com/other")),
    );

    expect(await asOperator.action(api.posts.checkCaption, { postId })).toBe("match");
    expect(await asOperator.action(api.posts.checkCaption, { postId })).toBe("mismatch");
  });

  test("rejects X results if the creator replaced the post during the lookup", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId, submissionId } = await seedPost(t);
    const asOperator = await seedOperator(t, "caption-operator");
    const caption = "Driftwood demo";
    await t.run((ctx) => ctx.db.patch("submissions", submissionId, { caption }));
    vi.stubEnv("X_BEARER_TOKEN", "x-test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await fixture.asCreator.mutation(api.posts.replace, {
          postId,
          url: "https://x.com/driftwood_dev/status/1843000000000000002",
        });
        return Response.json({ data: { id: "1843000000000000001", text: caption } });
      }),
    );

    await expectApiError(
      () => asOperator.action(api.posts.checkCaption, { postId }),
      "invalid_state",
      "post_inactive",
    );
  });

  test("rejects a creator and skips the lookup for a submission without a caption", async () => {
    const t = convexTest(schema, modules);
    const { postId, fixture } = await seedPost(t);
    const asOperator = await seedOperator(t, "caption-operator");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expectApiError(
      () => fixture.asCreator.action(api.posts.checkCaption, { postId }),
      "forbidden",
    );
    expect(await asOperator.action(api.posts.checkCaption, { postId })).toBe("no_caption");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("posts.checkMyCaption", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function seedCaptionPost(t: TestConvex, hasVideo: boolean) {
    const { fixture, postId, submissionId } = await seedPost(t);
    await t.run(async (ctx) => {
      const submission = await ctx.db.get("submissions", submissionId);
      if (!submission) throw new Error("Expected an approved submission");
      await ctx.db.patch("submissions", submissionId, {
        caption: "Café #ad\nhttps://example.com/launch",
        mediaId: hasVideo ? submission.mediaId : undefined,
      });
      await ctx.db.insert("xAccounts", {
        creatorId: fixture.creatorId,
        xUserId: "100",
        username: "driftwood_dev",
        displayName: "Driftwood",
        linkedAt: Date.now(),
        updatedAt: Date.now(),
        status: "connected",
      });
    });
    return { fixture, postId };
  }

  function stubLookup(fields: Record<string, unknown> = {}, includes?: Record<string, unknown>) {
    vi.stubEnv("X_BEARER_TOKEN", "fixture-token");
    const lookup = vi.fn().mockResolvedValue(
      Response.json({
        data: {
          id: POST_URL.split("/").at(-1),
          text: "Cafe\u0301 #ad\r\nhttps://t.co/link",
          entities: {
            urls: [{ url: "https://t.co/link", expanded_url: "https://example.com/launch" }],
          },
          author_id: "100",
          created_at: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(),
          ...fields,
        },
        ...(includes === undefined ? {} : { includes }),
      }),
    );
    vi.stubGlobal("fetch", lookup);
    return lookup;
  }

  /** A published post carrying one video, as X returns it with media expansions. */
  const withVideo = (durationMs = 21_500) =>
    [
      { attachments: { media_keys: ["7_1"] } },
      {
        media: [
          {
            media_key: "7_1",
            type: "video",
            duration_ms: durationMs,
            variants: [
              {
                bit_rate: 2_176_000,
                content_type: "video/mp4",
                url: "https://video.twimg.com/hi.mp4",
              },
              {
                bit_rate: 256_000,
                content_type: "video/mp4",
                url: "https://video.twimg.com/lo.mp4",
              },
              { content_type: "application/x-mpegURL", url: "https://video.twimg.com/p.m3u8" },
            ],
          },
        ],
      },
    ] as const;

  test("verifies an owned caption-only match once and records X's publish time", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    const lookup = stubLookup();

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "match",
    });
    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "alreadyChecked",
    });
    const post = await fixture.asCreator.query(api.posts.get, { postId });
    expect(post).toMatchObject({
      isVerified: true,
      captionCheck: "match",
      postedAt: expect.any(Number),
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  test("with fingerprinting off a video draft still waits for a reviewer", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, true);
    stubLookup(...withVideo());

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "match",
    });
    const post = await t.run((ctx) => ctx.db.get("posts", postId));
    expect(post).toMatchObject({ captionCheck: "match", isVerified: false });
    expect(post).not.toHaveProperty("videoCheck");
    expect(await t.run((ctx) => ctx.db.query("postVerifications").collect())).toHaveLength(0);
  });

  test("a video draft published without a video does not verify on its caption alone", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "true");
    const { fixture, postId } = await seedCaptionPost(t, true);
    stubLookup();

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "videoMissing",
    });
    expect(await fixture.asCreator.query(api.posts.get, { postId })).toMatchObject({
      captionCheck: "match",
      isVerified: false,
    });
  });

  // The two tests below start a real workflow, which outruns Vitest's 5s default
  // on a loaded machine.
  test("a matching video draft starts a video check instead of verifying", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "true");
    workflowTest.register(t);
    const { fixture, postId } = await seedCaptionPost(t, true);
    stubLookup(...withVideo());

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "checkingVideo",
    });
    expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
      captionCheck: "match",
      videoCheck: "checking",
      isVerified: false,
    });
    const verification = await t.run((ctx) =>
      ctx.db
        .query("postVerifications")
        .withIndex("by_postId", (q) => q.eq("postId", postId))
        .unique(),
    );
    // The cheapest MP4 is what a transcription provider gets billed for.
    expect(verification).toMatchObject({
      status: "pending",
      publishedDurationMs: 21_500,
      publishedVideoUrl: "https://video.twimg.com/lo.mp4",
    });
  }, 20_000);

  test("a second check while the video is being compared does not start another", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("VIDEO_FINGERPRINT_ENABLED", "true");
    workflowTest.register(t);
    const { fixture, postId } = await seedCaptionPost(t, true);
    stubLookup(...withVideo());

    await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "checkingVideo",
    });
    expect(await t.run((ctx) => ctx.db.query("postVerifications").collect())).toHaveLength(1);
  }, 20_000);

  test("does not verify another X account's identical caption", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    stubLookup({ author_id: "200" });

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "mismatch",
      publishedCaption: "Café #ad\r\nhttps://example.com/launch",
    });
    expect(await fixture.asCreator.query(api.posts.get, { postId })).toMatchObject({
      isVerified: false,
    });
  });

  // The single-post lookup spells reposts `repost_count` (checked live Nov 22, 2026);
  // the batch lookup the sync uses says `retweet_count`.
  const publicMetrics = {
    impression_count: 1250,
    like_count: 38,
    reply_count: 3,
    repost_count: 7,
    quote_count: 1,
  };

  test("stores the counts read at verification, in the same X request", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    const lookup = stubLookup({ public_metrics: publicMetrics });

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "match",
    });

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(String(lookup.mock.calls[0]![0])).toContain("public_metrics");
    expect(await fixture.asCreator.query(api.posts.get, { postId })).toMatchObject({
      isVerified: true,
      views: 1250,
      viewsUpdatedAt: expect.any(Number),
      likes: 38,
      comments: 3,
      reposts: 7,
      quotes: 1,
    });
    const history = await t.run((ctx) =>
      ctx.db
        .query("postMetricSnapshots")
        .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
        .take(10),
    );
    expect(history).toEqual([
      expect.objectContaining({
        postId,
        observedAt: expect.any(Number),
        views: 1250,
        likes: 38,
        comments: 3,
        reposts: 7,
        quotes: 1,
      }),
    ]);
  });

  // With the sync on, verification also schedules an immediate X read. Runs just that
  // read, not the cutoff reads 30 days out.
  async function runVerificationRead(t: TestConvex) {
    vi.advanceTimersToNextTimer();
    await t.finishInProgressScheduledFunctions();
  }

  test("with the sync on, counts from the caption check stand in for the verification read", async () => {
    vi.useFakeTimers();
    vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    const lookup = stubLookup({ public_metrics: publicMetrics });

    await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
    await runVerificationRead(t);

    expect(lookup).toHaveBeenCalledTimes(1);
  });

  test("with the sync on, the verification read still runs when the caption check had no counts", async () => {
    vi.useFakeTimers();
    vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    const lookup = stubLookup({ public_metrics: { ...publicMetrics, impression_count: -1 } });

    await fixture.asCreator.action(api.posts.checkMyCaption, { postId });
    await runVerificationRead(t);

    expect(lookup).toHaveBeenCalledTimes(2);
    expect(String(lookup.mock.calls[1]![0])).toContain("tweets?ids=");
  });

  test("stores no counts when a match leaves the post unverified", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, true);
    stubLookup({ public_metrics: publicMetrics });

    await fixture.asCreator.action(api.posts.checkMyCaption, { postId });

    const post = await fixture.asCreator.query(api.posts.get, { postId });
    expect(post).toMatchObject({ isVerified: false });
    expect(post).not.toHaveProperty("views");
    expect(post).not.toHaveProperty("likes");
  });

  test("unusable counts never block verification", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedCaptionPost(t, false);
    stubLookup({ public_metrics: { ...publicMetrics, impression_count: -1 } });

    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "match",
    });

    const post = await fixture.asCreator.query(api.posts.get, { postId });
    expect(post).toMatchObject({ isVerified: true });
    expect(post).not.toHaveProperty("views");
    expect(post).not.toHaveProperty("likes");
  });

  test("does not call X for someone else's post or for a video without a caption", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    const other = await seedUser(t, { subject: "other-caption-caller" });
    const lookup = stubLookup();

    await expectApiError(() => other.action(api.posts.checkMyCaption, { postId }), "not_found");
    expect(await fixture.asCreator.action(api.posts.checkMyCaption, { postId })).toEqual({
      status: "manualReview",
    });
    expect(lookup).not.toHaveBeenCalled();
  });
});
