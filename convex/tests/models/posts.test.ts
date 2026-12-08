/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Id } from "../../_generated/dataModel";
import {
  createPost,
  listEarningPosts,
  listPosts,
  replacePost,
  requirePost,
  unverifyPost,
  updatePostEngagement,
  updatePostViews,
  verifyPost,
} from "../../models/posts";
import { listOpportunityDeliverables } from "../../models/deliverableDrafts";
import { recordPostRemoval } from "../../models/earningSources";
import schema from "../../schema";
import {
  expectApiError,
  seedAssignment,
  seedCampaign,
  seedCreatorId,
  seedDeliverable,
  seedDispute,
  seedMembership,
  seedOneSubmission,
  seedOpportunity,
  seedSubmission,
  seedSubmissionVideo,
  type AssignmentFixture,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

const POST_ID = "1843000000000000001";
const POST_URL = `https://x.com/driftwood_dev/status/${POST_ID}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-07T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Reads every post so rejections can assert nothing was written. */
async function storedPosts(t: TestConvex) {
  return await t.run(async (ctx) => await ctx.db.query("posts").take(10));
}

describe("createPost", () => {
  test("creates an unverified post for the creator's approved submission", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    const campaignId = await t.run(
      async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
    );

    const postId = await t.run(
      async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
    );

    expect(await storedPosts(t)).toEqual([
      {
        _id: postId,
        _creationTime: expect.any(Number),
        submissionId,
        campaignId,
        creatorId: fixture.creatorId,
        url: POST_URL,
        xPostId: POST_ID,
        isActive: true,
        isVerified: false,
        earningsTrackingVersion: 1,
      },
    ]);
  });

  test.each([
    ["twitter.com", "https://twitter.com/driftwood_dev/status/1843000000000000001"],
    ["www and a trailing slash", "https://www.x.com/driftwood_dev/status/1843000000000000001/"],
    [
      "mobile and a query",
      "https://mobile.twitter.com/driftwood_dev/status/1843000000000000001?s=20",
    ],
    ["http and spaces", "  http://x.com/driftwood_dev/status/1843000000000000001  "],
    ["a photo link", "https://x.com/driftwood_dev/status/1843000000000000001/photo/1"],
    ["a video link", "https://x.com/driftwood_dev/status/1843000000000000001/video/1"],
    ["an uppercase handle", "https://x.com/Driftwood_Dev/status/1843000000000000001"],
    ["login details", "https://user:pass@x.com/driftwood_dev/status/1843000000000000001"],
  ])("stores the canonical x.com link for %s", async (_label, url) => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");

    await t.run(async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url }));

    expect((await storedPosts(t))[0]).toMatchObject({ url: POST_URL, xPostId: POST_ID });
  });

  test.each([
    ["/i/web/status", "https://x.com/i/web/status/1843000000000000001"],
    ["/i/status", "https://twitter.com/i/status/1843000000000000001?s=20"],
  ])("stores a handle-less link for %s", async (_label, url) => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");

    await t.run(async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url }));

    expect((await storedPosts(t))[0]).toMatchObject({
      url: `https://x.com/i/status/${POST_ID}`,
      xPostId: POST_ID,
    });
  });

  test.each([
    ["a blank link", "   "],
    ["another site", "https://instagram.com/p/C1234567890"],
    ["a lookalike domain", "https://x.com.evil.example/driftwood_dev/status/1843000000000000001"],
    ["a profile instead of a post", "https://x.com/driftwood_dev"],
    ["a non-numeric post id", "https://x.com/driftwood_dev/status/latest"],
    ["a status link without an id", "https://x.com/driftwood_dev/status/"],
    ["a non-web scheme", "javascript:alert(1)"],
    ["text that isn't a URL", "my post"],
  ])("refuses %s without writing", async (_label, url) => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");

    await expect(
      t.run(async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url })),
    ).rejects.toMatchObject({ data: { code: "invalid_state" } });
    expect(await storedPosts(t)).toEqual([]);
  });

  test.each(["pending", "changesRequested"] as const)("refuses a %s submission", async (status) => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, status);

    await expect(
      t.run(
        async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
      ),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "submission_not_approved" },
    });
    expect(await storedPosts(t)).toEqual([]);
  });

  test.each(["termsPending", "completed", "cancelled"] as const)(
    "refuses when the assignment is %s",
    async (status) => {
      const t = convexTest(schema, modules);
      const { fixture, submissionId } = await seedOneSubmission(t, "approved", { status });

      await expect(
        t.run(
          async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
        ),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "assignment_not_active" },
      });
      expect(await storedPosts(t)).toEqual([]);
    },
  );

  test("allows only one post per submission", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    await t.run(
      async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
    );
    const before = await storedPosts(t);

    await expect(
      t.run(
        async (ctx) =>
          await createPost(ctx, fixture.creatorId, {
            submissionId,
            url: "https://x.com/driftwood_dev/status/1843000000000000002",
          }),
      ),
    ).rejects.toMatchObject({ data: { code: "conflict", reason: "already_posted" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("refuses a post another submission already uses, in any link format", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    const otherSubmissionId = await seedSubmission(t, fixture, "changesRequested");
    await t.run(
      async (ctx) =>
        await ctx.db.insert("posts", {
          submissionId: otherSubmissionId,
          campaignId: (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
          creatorId: fixture.creatorId,
          url: POST_URL,
          xPostId: POST_ID,
          isActive: true,
          isVerified: false,
        }),
    );
    const before = await storedPosts(t);

    await expect(
      t.run(
        async (ctx) =>
          await createPost(ctx, fixture.creatorId, {
            submissionId,
            url: `https://x.com/i/web/status/${POST_ID}`,
          }),
      ),
    ).rejects.toMatchObject({ data: { code: "conflict", reason: "post_already_used" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("conceals another creator's submission", async () => {
    const t = convexTest(schema, modules);
    const { submissionId } = await seedOneSubmission(t, "approved");
    const otherCreatorId = await seedCreatorId(t, "other_creator");

    await expectApiError(
      () =>
        t.run(
          async (ctx) => await createPost(ctx, otherCreatorId, { submissionId, url: POST_URL }),
        ),
      "not_found",
    );
    expect(await storedPosts(t)).toEqual([]);
  });

  test("reports a missing submission as not found", async () => {
    const t = convexTest(schema, modules);
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    await t.run(async (ctx) => await ctx.db.delete("submissions", submissionId));

    await expectApiError(
      () =>
        t.run(
          async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
        ),
      "not_found",
    );
  });
});

describe("requirePost", () => {
  async function seedPost(t: TestConvex) {
    const { fixture, submissionId } = await seedOneSubmission(t, "approved");
    const postId: Id<"posts"> = await t.run(
      async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
    );
    return { fixture, postId };
  }

  test("returns the post to its creator, the owning company, and operators", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);

    for (const viewer of [
      { role: "creator" as const, creatorId: fixture.creatorId },
      { role: "company" as const, companyId: fixture.membership.companyId },
      { role: "operator" as const },
    ]) {
      const post = await t.run(async (ctx) => await requirePost(ctx, viewer, postId));
      expect(post._id).toBe(postId);
    }
  });

  test("still returns a replaced post, so disputes can see the old link", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedPost(t);
    await replaceFixturePost(t, fixture, postId);

    const post = await t.run(
      async (ctx) =>
        await requirePost(ctx, { role: "creator", creatorId: fixture.creatorId }, postId),
    );

    expect(post).toMatchObject({ url: POST_URL, isActive: false });
  });

  test("conceals the post from other creators and companies", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    const otherCreatorId = await seedCreatorId(t, "other_creator");
    const { membership: otherMembership } = await seedMembership(t, "other_company");

    for (const viewer of [
      { role: "creator" as const, creatorId: otherCreatorId },
      { role: "company" as const, companyId: otherMembership.companyId },
    ]) {
      await expectApiError(
        () => t.run(async (ctx) => await requirePost(ctx, viewer, postId)),
        "not_found",
      );
    }
  });

  test("reports a missing post as not found", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPost(t);
    await t.run(async (ctx) => await ctx.db.delete("posts", postId));

    await expectApiError(
      () => t.run(async (ctx) => await requirePost(ctx, { role: "operator" }, postId)),
      "not_found",
    );
  });
});

const firstPage = { numItems: 10, cursor: null };

/**
 * Adds another creator's post to the fixture's campaign: a new assignment on
 * the same opportunity, an approved submission, and the post.
 */
async function addPost(t: TestConvex, fixture: AssignmentFixture, subject: string) {
  vi.setSystemTime(Date.now() + 1000);
  const creatorId = await seedCreatorId(t, subject);
  const opportunityId = await t.run(
    async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.opportunityId,
  );
  const assignmentId = await seedAssignment(t, { opportunityId, creatorId, status: "active" });
  const creator = await t.run((ctx) => ctx.db.get("creators", creatorId));
  if (!creator) throw new Error("expected seeded creator");
  const mediaId = await seedSubmissionVideo(t, { assignmentId, creatorUserId: creator.userId });
  return await t.run(async (ctx) => {
    const submissionId = await ctx.db.insert("submissions", {
      assignmentId,
      // Same opportunity as the fixture, so the same deliverable.
      deliverableId: fixture.deliverableId,
      mediaId,
      draftDescription: "Another draft",
      usesAiReview: false,
      status: "approved",
      reviewerType: "companyUser",
      reviewedBy: fixture.membership._id,
      reviewedAt: Date.now(),
    });
    return await createPost(ctx, creatorId, {
      submissionId,
      url: `https://x.com/${subject}/status/${Date.now()}`,
    });
  });
}

/** Seeds the fixture's approved submission and its post. */
async function seedFixturePost(t: TestConvex) {
  const { fixture, submissionId } = await seedOneSubmission(t, "approved");
  const postId = await t.run(
    async (ctx) => await createPost(ctx, fixture.creatorId, { submissionId, url: POST_URL }),
  );
  const campaignId = await t.run(
    async (ctx) => (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId,
  );
  return { fixture, postId, campaignId };
}

describe("post creatorId", () => {
  test("a new post records the creator who posted it", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);

    const post = await t.run(async (ctx) => await ctx.db.get("posts", postId));

    expect(post?.creatorId).toBe(fixture.creatorId);
  });

  test("a replacement carries the creator across", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);

    const replacement = await t.run(
      async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL }),
    );

    expect(replacement.creatorId).toBe(fixture.creatorId);
  });

  test("the index finds a creator's active posts and not another creator's", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedFixturePost(t);
    await addPost(t, fixture, "other_creator");

    const mine = await t.run(
      async (ctx) =>
        await ctx.db
          .query("posts")
          .withIndex("by_creatorId_and_isActive_and_postedAt", (q) =>
            q.eq("creatorId", fixture.creatorId).eq("isActive", true),
          )
          .collect(),
    );

    expect(mine).toHaveLength(1);
    expect(mine[0]?.creatorId).toBe(fixture.creatorId);
  });
});

const ids = (page: { _id: Id<"posts"> }[]) => page.map((post) => post._id);

describe("listPosts by assignment", () => {
  test("returns the assignment's post to its creator, its company, and operators", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await addPost(t, fixture, "other_creator");

    for (const viewer of [
      { role: "creator" as const, creatorId: fixture.creatorId },
      { role: "company" as const, companyId: fixture.membership.companyId },
      { role: "operator" as const },
    ]) {
      const result = await t.run(
        async (ctx) =>
          await listPosts(ctx, viewer, {
            assignmentId: fixture.assignmentId,
            paginationOpts: firstPage,
          }),
      );
      expect(ids(result.page)).toEqual([postId]);
      expect(result.isDone).toBe(true);
    }
  });

  test("returns each approved deliverable's post, newest first, while another is in review", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId: firstPostId } = await seedFixturePost(t);
    const secondDeliverableId = await seedDeliverable(t, fixture);
    const thirdDeliverableId = await seedDeliverable(t, fixture);
    vi.setSystemTime(Date.now() + 1000);
    const secondPostId = await t.run(async (ctx) => {
      const submissionId = await ctx.db.insert("submissions", {
        assignmentId: fixture.assignmentId,
        deliverableId: secondDeliverableId,
        mediaId: fixture.mediaId,
        draftDescription: "Follow-up thread on two weeks of results.",
        usesAiReview: false,
        status: "approved",
        reviewerType: "companyUser",
        reviewedBy: fixture.membership._id,
        reviewedAt: Date.now(),
      });
      return await createPost(ctx, fixture.creatorId, {
        submissionId,
        url: "https://x.com/driftwood_dev/status/1843000000000000002",
      });
    });
    // The assignment's newest submission is now a pending draft for a third deliverable.
    await t.run(
      async (ctx) =>
        await ctx.db.insert("submissions", {
          assignmentId: fixture.assignmentId,
          deliverableId: thirdDeliverableId,
          mediaId: fixture.mediaId,
          draftDescription: "Unboxing video.",
          usesAiReview: false,
          status: "pending",
        }),
    );

    const result = await t.run(
      async (ctx) =>
        await listPosts(
          ctx,
          { role: "operator" },
          { assignmentId: fixture.assignmentId, paginationOpts: firstPage },
        ),
    );

    expect(ids(result.page)).toEqual([secondPostId, firstPostId]);
    expect(result.isDone).toBe(true);
  });

  test("returns only the active post after a replacement", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    const newPostId = await replaceFixturePost(t, fixture, postId);

    const result = await t.run(
      async (ctx) =>
        await listPosts(
          ctx,
          { role: "operator" },
          { assignmentId: fixture.assignmentId, paginationOpts: firstPage },
        ),
    );

    expect(ids(result.page)).toEqual([newPostId]);
  });

  test.each(["pending", "changesRequested", "approved"] as const)(
    "returns an empty page when the latest submission is %s with no post",
    async (status) => {
      const t = convexTest(schema, modules);
      const { fixture } = await seedOneSubmission(t, status);

      const result = await t.run(
        async (ctx) =>
          await listPosts(
            ctx,
            { role: "operator" },
            { assignmentId: fixture.assignmentId, paginationOpts: firstPage },
          ),
      );

      expect(result.page).toEqual([]);
      expect(result.isDone).toBe(true);
    },
  );

  test("conceals another creator's assignment", async () => {
    const t = convexTest(schema, modules);
    const { fixture } = await seedFixturePost(t);
    const otherCreatorId = await seedCreatorId(t, "other_creator");

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await listPosts(
              ctx,
              { role: "creator", creatorId: otherCreatorId },
              { assignmentId: fixture.assignmentId, paginationOpts: firstPage },
            ),
        ),
      "not_found",
    );
  });
});

describe("listPosts by campaign", () => {
  test("leaves out replaced posts", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId, campaignId } = await seedFixturePost(t);
    const newPostId = await replaceFixturePost(t, fixture, postId);

    const result = await t.run(
      async (ctx) =>
        await listPosts(ctx, { role: "operator" }, { campaignId, paginationOpts: firstPage }),
    );

    expect(ids(result.page)).toEqual([newPostId]);
  });

  test("lists the campaign's posts newest first and excludes other campaigns", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId, campaignId } = await seedFixturePost(t);
    const second = await addPost(t, fixture, "second_creator");
    const third = await addPost(t, fixture, "third_creator");
    const other = await seedOpportunity(t, { subject: "other_owner", orgId: "org_other" });
    const otherCreatorId = await seedCreatorId(t, "other_campaign_creator");
    const otherAssignmentId = await seedAssignment(t, {
      opportunityId: other.opportunityId,
      creatorId: otherCreatorId,
      status: "active",
    });
    const otherCreator = await t.run((ctx) => ctx.db.get("creators", otherCreatorId));
    if (!otherCreator) throw new Error("expected seeded creator");
    const otherMediaId = await seedSubmissionVideo(t, {
      assignmentId: otherAssignmentId,
      creatorUserId: otherCreator.userId,
    });
    await t.run(async (ctx) => {
      const [otherDeliverable] = await listOpportunityDeliverables(ctx, other.opportunityId);
      const submissionId = await ctx.db.insert("submissions", {
        assignmentId: otherAssignmentId,
        deliverableId: otherDeliverable._id,
        mediaId: otherMediaId,
        draftDescription: "Other campaign draft",
        usesAiReview: false,
        status: "approved",
        reviewerType: "companyUser",
        reviewedBy: other.membership._id,
        reviewedAt: Date.now(),
      });
      await createPost(ctx, otherCreatorId, {
        submissionId,
        url: "https://x.com/other_creator/status/1",
      });
    });

    for (const viewer of [
      { role: "company" as const, companyId: fixture.membership.companyId },
      { role: "operator" as const },
    ]) {
      const result = await t.run(
        async (ctx) => await listPosts(ctx, viewer, { campaignId, paginationOpts: firstPage }),
      );
      expect(ids(result.page)).toEqual([third, second, postId]);
    }
  });

  test("pages through a campaign's posts", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId, campaignId } = await seedFixturePost(t);
    const second = await addPost(t, fixture, "second_creator");
    const third = await addPost(t, fixture, "third_creator");
    const operator = { role: "operator" as const };

    const first = await t.run(
      async (ctx) =>
        await listPosts(ctx, operator, {
          campaignId,
          paginationOpts: { numItems: 2, cursor: null },
        }),
    );
    const next = await t.run(
      async (ctx) =>
        await listPosts(ctx, operator, {
          campaignId,
          paginationOpts: { numItems: 2, cursor: first.continueCursor },
        }),
    );

    expect([...ids(first.page), ...ids(next.page)]).toEqual([third, second, postId]);
  });

  test("conceals another company's campaign", async () => {
    const t = convexTest(schema, modules);
    const { campaignId } = await seedFixturePost(t);
    const other = await seedCampaign(t, { subject: "other_owner", orgId: "org_other" });

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await listPosts(
              ctx,
              { role: "company", companyId: other.membership.companyId },
              { campaignId, paginationOpts: firstPage },
            ),
        ),
      "not_found",
    );
  });

  test("refuses creators, who only see their own posts", async () => {
    const t = convexTest(schema, modules);
    const { fixture, campaignId } = await seedFixturePost(t);

    await expectApiError(
      () =>
        t.run(
          async (ctx) =>
            await listPosts(
              ctx,
              { role: "creator", creatorId: fixture.creatorId },
              { campaignId, paginationOpts: firstPage },
            ),
        ),
      "forbidden",
    );
  });
});

describe("listPosts filters", () => {
  test.each([
    ["neither filter", {}],
    ["both filters", { both: true }],
  ])("refuses %s", async (_label, mode) => {
    const t = convexTest(schema, modules);
    const { fixture, campaignId } = await seedFixturePost(t);
    const filters = "both" in mode ? { assignmentId: fixture.assignmentId, campaignId } : {};

    await expect(
      t.run(
        async (ctx) =>
          await listPosts(ctx, { role: "operator" }, { ...filters, paginationOpts: firstPage }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_filter" } });
  });
});

const NEW_URL = "https://x.com/driftwood_dev/status/1843000000000000009";
const VIEWS = 48_000;
const ENGAGEMENT = { likes: 120, comments: 14, reposts: 9, quotes: 3 };
/** When the post went live on X, as an operator reads it off the post. */
const POSTED_AT = new Date("2026-10-07T09:30:00Z").getTime();

/** Replaces the fixture's post with `NEW_URL`, returning the new post's id. */
async function replaceFixturePost(t: TestConvex, fixture: AssignmentFixture, postId: Id<"posts">) {
  const replacement = await t.run(
    async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL }),
  );
  return replacement._id;
}

describe("replacePost", () => {
  test("keeps the old post as an inactive record and creates a new active one", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await t.run(async (ctx) => {
      await updatePostViews(ctx, postId, VIEWS);
      await updatePostEngagement(ctx, postId, ENGAGEMENT);
    });
    const old = await t.run(async (ctx) => await ctx.db.get("posts", postId));

    const result = await t.run(
      async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL }),
    );

    expect(await t.run(async (ctx) => await ctx.db.get("posts", postId))).toEqual({
      ...old,
      isActive: false,
    });
    const stored = await t.run(async (ctx) => await ctx.db.get("posts", result._id));
    expect(result).toEqual(stored);
    expect(stored).toEqual({
      _id: result._id,
      _creationTime: expect.any(Number),
      submissionId: old!.submissionId,
      campaignId: old!.campaignId,
      creatorId: fixture.creatorId,
      url: NEW_URL,
      xPostId: "1843000000000000009",
      isActive: true,
      isVerified: false,
      earningsTrackingVersion: 1,
    });
  });

  test("refuses a post that was already replaced", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await replaceFixturePost(t, fixture, postId);
    const before = await storedPosts(t);

    await expect(
      t.run(
        async (ctx) =>
          await replacePost(ctx, fixture.creatorId, postId, {
            url: "https://x.com/driftwood_dev/status/1843000000000000010",
          }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_inactive" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("refuses a verified post without changing it", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL })),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_verified" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test.each(["completed", "cancelled"] as const)(
    "refuses when the assignment is %s",
    async (status) => {
      const t = convexTest(schema, modules);
      const { fixture, postId } = await seedFixturePost(t);
      await t.run(
        async (ctx) => await ctx.db.patch("assignments", fixture.assignmentId, { status }),
      );

      await expect(
        t.run(async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL })),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "assignment_not_active" },
      });
    },
  );

  test("refuses a post another submission already uses", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    const otherPostId = await addPost(t, fixture, "other_creator");
    const otherUrl = (await t.run(async (ctx) => await ctx.db.get("posts", otherPostId)))!.url;
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: otherUrl })),
    ).rejects.toMatchObject({ data: { code: "conflict", reason: "post_already_used" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("accepts the submission's own post again, in another link format", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    const newPostId = await replaceFixturePost(t, fixture, postId);

    const result = await t.run(
      async (ctx) =>
        await replacePost(ctx, fixture.creatorId, newPostId, {
          url: `https://x.com/i/web/status/${POST_ID}`,
        }),
    );

    expect(result).toMatchObject({
      url: `https://x.com/i/status/${POST_ID}`,
      xPostId: POST_ID,
      isActive: true,
    });
  });

  test("refuses a link that isn't an X post", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    const before = await storedPosts(t);

    await expect(
      t.run(
        async (ctx) =>
          await replacePost(ctx, fixture.creatorId, postId, { url: "https://x.com/driftwood_dev" }),
      ),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "url_invalid" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("conceals another creator's post", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const otherCreatorId = await seedCreatorId(t, "other_creator");

    await expectApiError(
      () => t.run(async (ctx) => await replacePost(ctx, otherCreatorId, postId, { url: NEW_URL })),
      "not_found",
    );
  });
});

describe("verifyPost", () => {
  test("verification after campaign closure starts the accepted post's own earnings window", async () => {
    const t = convexTest(schema, modules);
    const { postId, campaignId } = await seedFixturePost(t);
    await t.run((ctx) =>
      ctx.db.patch("campaigns", campaignId, { status: "closed", closedAt: Date.now() }),
    );
    vi.setSystemTime(Date.now() + 10 * 86_400_000);
    const verifiedAt = Date.now();

    const post = await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    expect(post).toMatchObject({ isVerified: true, firstVerifiedAt: verifiedAt });
    expect(await t.run((ctx) => ctx.db.query("deliverableEarnings").take(1))).toMatchObject([
      { postId, startedAt: verifiedAt, endsAt: verifiedAt + 30 * 86_400_000 },
    ]);
    expect(
      await t.run((ctx) =>
        listEarningPosts(ctx, verifiedAt + 31 * 86_400_000, { numItems: 10, cursor: null }),
      ),
    ).toMatchObject({ page: [{ postId }] });
  });

  /** The X reads scheduled so far, by function, time, and arguments. */
  async function scheduledReads(t: TestConvex) {
    const jobs = await t.run(
      async (ctx) => await ctx.db.system.query("_scheduled_functions").take(20),
    );
    return jobs
      .filter((job) => job.name.startsWith("xMetrics:"))
      .map(({ name, scheduledTime, args }) => ({ name, scheduledTime, args }));
  }

  test("first verification schedules an X read now and two just before earnings end", async () => {
    vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);

    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    const post = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    const cutoffAt = post!.firstVerifiedAt! + 30 * 24 * 60 * 60 * 1000;
    expect(await scheduledReads(t)).toEqual([
      {
        name: "xMetrics:collect",
        scheduledTime: Date.now(),
        args: [{ postIds: [postId], readSince: Date.now() }],
      },
      {
        name: "xMetrics:collectForCutoff",
        scheduledTime: cutoffAt - 4 * 60_000,
        args: [{ postId, cutoffAt }],
      },
      {
        name: "xMetrics:collectForCutoff",
        scheduledTime: cutoffAt - 2 * 60_000,
        args: [{ postId, cutoffAt }],
      },
    ]);
  });

  test("re-verifying a post schedules no new reads", async () => {
    vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run(async (ctx) => await unverifyPost(ctx, postId));

    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    expect(await scheduledReads(t)).toHaveLength(3);
  });

  test("verifying a replacement schedules one read now and no cutoff reads", async () => {
    vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run(async (ctx) => await unverifyPost(ctx, postId));
    const replacementId = await replaceFixturePost(t, fixture, postId);

    await t.run(async (ctx) => await verifyPost(ctx, replacementId, { postedAt: POSTED_AT }));

    // Settlement keeps reading the original post and holds the replacement for
    // review, so the reviewer just gets a current reading of the new link.
    const reads = (await scheduledReads(t)).filter((read) =>
      JSON.stringify(read.args).includes(replacementId),
    );
    expect(reads).toEqual([
      {
        name: "xMetrics:collect",
        scheduledTime: Date.now(),
        args: [{ postIds: [replacementId], readSince: Date.now() }],
      },
    ]);
  });

  test("schedules no X reads while the sync is switched off", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);

    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    expect(await scheduledReads(t)).toEqual([]);
  });

  test("marks an unverified post verified with when it went live on X", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);

    const result = await t.run(
      async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }),
    );

    const stored = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    expect(result).toEqual(stored);
    expect(stored).toMatchObject({ isVerified: true, postedAt: POSTED_AT });
  });

  test.each([
    ["a future time", () => Date.now() + 60_000],
    ["a fractional time", () => POSTED_AT + 0.5],
    ["a negative time", () => -1],
  ])("refuses %s without writing", async (_label, postedAt) => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: postedAt() })),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_posted_at" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test.each(["completed", "cancelled"] as const)(
    "refuses when the assignment is %s without writing",
    async (status) => {
      const t = convexTest(schema, modules);
      const { fixture, postId } = await seedFixturePost(t);
      await t.run(
        async (ctx) => await ctx.db.patch("assignments", fixture.assignmentId, { status }),
      );
      const before = await storedPosts(t);

      await expect(
        t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT })),
      ).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "assignment_not_active" },
      });
      expect(await storedPosts(t)).toEqual(before);
    },
  );

  test("refuses a replaced post", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await replaceFixturePost(t, fixture, postId);

    await expect(
      t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT })),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_inactive" } });
  });

  test("refuses a post that is already verified", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    await expect(
      t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT })),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "post_already_verified" },
    });
  });

  test("reports a missing post as not found", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await ctx.db.delete("posts", postId));

    await expectApiError(
      () => t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT })),
      "not_found",
    );
  });
});

describe("updatePostViews", () => {
  test("stores the views and when they were fetched, leaving engagement alone", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run(async (ctx) => await updatePostEngagement(ctx, postId, ENGAGEMENT));

    const result = await t.run(async (ctx) => await updatePostViews(ctx, postId, VIEWS));

    const stored = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    expect(result).toEqual(stored);
    expect(stored).toMatchObject({ ...ENGAGEMENT, views: VIEWS, viewsUpdatedAt: Date.now() });
  });

  test("refuses a replaced post", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await replaceFixturePost(t, fixture, postId);
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await updatePostViews(ctx, postId, VIEWS)),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_inactive" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test.each([
    ["a negative count", -1],
    ["a fractional count", 1.5],
    ["a non-finite count", Number.POSITIVE_INFINITY],
  ])("refuses %s without writing", async (_label, views) => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await updatePostViews(ctx, postId, views)),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "invalid_views" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("reports a missing post as not found", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await ctx.db.delete("posts", postId));

    await expectApiError(
      () => t.run(async (ctx) => await updatePostViews(ctx, postId, VIEWS)),
      "not_found",
    );
  });
});

describe("updatePostEngagement", () => {
  test("replaying an observation does not overwrite a distinct reading at the same time", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 5 }));
    await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 6 }));
    expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({ likes: 6 });

    await t.run((ctx) => updatePostEngagement(ctx, postId, { likes: 5 }));
    expect(await t.run((ctx) => ctx.db.get("posts", postId))).toMatchObject({
      likes: 6,
      engagementUpdatedAt: { likes: Date.now() },
    });
    const snapshots = await t.run((ctx) =>
      ctx.db
        .query("postMetricSnapshots")
        .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
        .take(3),
    );
    expect(snapshots.map(({ likes }) => likes)).toEqual([5, 6]);
  });

  test("stores the counts without touching views or when they were fetched", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run(async (ctx) => await updatePostViews(ctx, postId, VIEWS));
    const before = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    vi.setSystemTime(Date.now() + 1000);

    const result = await t.run(async (ctx) => await updatePostEngagement(ctx, postId, ENGAGEMENT));

    const stored = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    expect(result).toEqual(stored);
    expect(stored).toEqual({
      ...before,
      ...ENGAGEMENT,
      engagementUpdatedAt: {
        likes: Date.now(),
        comments: Date.now(),
        reposts: Date.now(),
        quotes: Date.now(),
      },
    });
  });

  test("saves only the counts it is given, keeping the others", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run(async (ctx) => await updatePostEngagement(ctx, postId, ENGAGEMENT));

    await t.run(async (ctx) => await updatePostEngagement(ctx, postId, { likes: 150 }));

    const stored = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    expect(stored).toMatchObject({ ...ENGAGEMENT, likes: 150 });
  });

  test("refuses a replaced post", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await replaceFixturePost(t, fixture, postId);
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await updatePostEngagement(ctx, postId, ENGAGEMENT)),
    ).rejects.toMatchObject({ data: { code: "invalid_state", reason: "post_inactive" } });
    expect(await storedPosts(t)).toEqual(before);
  });

  test.each([
    ["a negative count", { ...ENGAGEMENT, quotes: -1 }, "quotes"],
    ["a fractional count", { ...ENGAGEMENT, likes: 1.5 }, "likes"],
    ["a non-finite count", { ...ENGAGEMENT, reposts: Number.POSITIVE_INFINITY }, "reposts"],
  ])("refuses %s without writing any count", async (_label, engagement, field) => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const before = await storedPosts(t);

    await expect(
      t.run(async (ctx) => await updatePostEngagement(ctx, postId, engagement)),
    ).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "invalid_engagement", field },
    });
    expect(await storedPosts(t)).toEqual(before);
  });

  test("reports a missing post as not found", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await ctx.db.delete("posts", postId));

    await expectApiError(
      () => t.run(async (ctx) => await updatePostEngagement(ctx, postId, ENGAGEMENT)),
      "not_found",
    );
  });
});

describe("unverifyPost", () => {
  test("retains the immutable earnings clock when a legacy post is missing its timestamp", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const verifiedAt = Date.now();
    await t.run((ctx) => verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    await t.run((ctx) => ctx.db.patch("posts", postId, { firstVerifiedAt: undefined }));
    vi.setSystemTime(verifiedAt + 86_400_000);
    const unverified = await t.run((ctx) => unverifyPost(ctx, postId));
    expect(unverified.firstVerifiedAt).toBe(verifiedAt);
  });

  test("keeps unknown legacy verification evidence through unverifying and replacement", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await t.run((ctx) =>
      ctx.db.patch("posts", postId, { isVerified: true, earningsTrackingVersion: undefined }),
    );
    const unverified = await t.run((ctx) => unverifyPost(ctx, postId));
    expect(unverified).toMatchObject({ earningsTimingUnknown: true });
    expect(unverified).not.toHaveProperty("firstVerifiedAt");
    const replacementId = await replaceFixturePost(t, fixture, postId);
    expect(await t.run((ctx) => ctx.db.get("posts", replacementId))).toMatchObject({
      earningsTimingUnknown: true,
    });
  });

  test("marks a verified post unverified so the creator can fix it", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));

    const result = await t.run(async (ctx) => await unverifyPost(ctx, postId));

    const stored = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    expect(result).toEqual(stored);
    expect(stored?.isVerified).toBe(false);
    expect(stored).not.toHaveProperty("postedAt");
    await t.run(async (ctx) => await replacePost(ctx, fixture.creatorId, postId, { url: NEW_URL }));
  });

  test.each(["completed", "cancelled"] as const)(
    "refuses when the assignment is %s without writing",
    async (status) => {
      const t = convexTest(schema, modules);
      const { fixture, postId } = await seedFixturePost(t);
      await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));
      await t.run(
        async (ctx) => await ctx.db.patch("assignments", fixture.assignmentId, { status }),
      );
      const before = await storedPosts(t);

      await expect(t.run(async (ctx) => await unverifyPost(ctx, postId))).rejects.toMatchObject({
        data: { code: "invalid_state", reason: "assignment_not_active" },
      });
      expect(await storedPosts(t)).toEqual(before);
    },
  );

  test("refuses a replaced post", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt: POSTED_AT }));
    // Only an unverified post can be replaced, so mark it inactive directly.
    await t.run(async (ctx) => await ctx.db.patch("posts", postId, { isActive: false }));

    await expect(t.run(async (ctx) => await unverifyPost(ctx, postId))).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "post_inactive" },
    });
  });

  test("refuses a post that isn't verified", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);

    await expect(t.run(async (ctx) => await unverifyPost(ctx, postId))).rejects.toMatchObject({
      data: { code: "invalid_state", reason: "post_not_verified" },
    });
  });

  test("reports a missing post as not found", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    await t.run(async (ctx) => await ctx.db.delete("posts", postId));

    await expectApiError(() => t.run(async (ctx) => await unverifyPost(ctx, postId)), "not_found");
  });
});

describe("listEarningPosts", () => {
  const day = 24 * 60 * 60 * 1000;

  /**
   * Verifies a post with the clock set to `verifiedAt`, which `verifyPost` records
   * as `firstVerifiedAt`. `postedAt` defaults to the same moment.
   */
  async function verifyAt(
    t: TestConvex,
    postId: Id<"posts">,
    verifiedAt: number,
    postedAt = verifiedAt,
  ) {
    const now = Date.now();
    vi.setSystemTime(verifiedAt);
    await t.run(async (ctx) => await verifyPost(ctx, postId, { postedAt }));
    vi.setSystemTime(now);
  }

  /** The post as the sync sees it. */
  async function earning(t: TestConvex, postId: Id<"posts">) {
    const post = await t.run(async (ctx) => await ctx.db.get("posts", postId));
    return { postId, xPostId: post!.xPostId };
  }

  test("collects only the 32-day post window while excluding inactive and unverified posts", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId: recent } = await seedFixturePost(t);
    const atCutoff = await addPost(t, fixture, "cutoff_creator");
    const tooOld = await addPost(t, fixture, "old_creator");
    const inactive = await addPost(t, fixture, "inactive_post");
    await addPost(t, fixture, "unverified_post");
    const now = Date.now();
    await verifyAt(t, recent, now - 10 * day);
    await verifyAt(t, atCutoff, now - 32 * day);
    await verifyAt(t, tooOld, now - 32 * day - 1);
    await verifyAt(t, inactive, now - 5 * day);
    // Flows only replace unverified posts; patch directly so only `isActive` differs.
    await t.run(async (ctx) => await ctx.db.patch("posts", inactive, { isActive: false }));

    const result = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );

    expect(result.isDone).toBe(true);
    expect(result.page).toEqual([await earning(t, atCutoff), await earning(t, recent)]);
  });

  test("a post verified late is synced for its full window, not cut short by postedAt", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const now = Date.now();
    // Went live 40 days ago but was only verified 15 days ago.
    await verifyAt(t, postId, now - 15 * day, now - 40 * day);

    const result = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );

    expect(result.page).toEqual([await earning(t, postId)]);
  });

  test("skips legacy verified posts whose original collection window is unknown", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const now = Date.now();
    await verifyAt(t, postId, now - day);
    // Legacy verifications have unknown timing and no `firstVerifiedAt`.
    await t.run(
      async (ctx) =>
        await ctx.db.patch("posts", postId, {
          firstVerifiedAt: undefined,
          earningsTimingUnknown: true,
        }),
    );

    const result = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );

    expect(result.page).toEqual([]);
  });

  test("skips posts with a recorded removal", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId: kept } = await seedFixturePost(t);
    const removed = await addPost(t, fixture, "removed_post");
    const now = Date.now();
    for (const id of [kept, removed]) await verifyAt(t, id, now - 2 * day);
    await t.run(
      async (ctx) =>
        await recordPostRemoval(ctx, {
          postId: removed,
          removedAt: now - day,
          sourceKey: "test-removal",
        }),
    );

    const result = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );

    expect(result.page).toEqual([await earning(t, kept)]);
  });

  test("skips posts on cancelled assignments but keeps completed and disputed ones", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId: disputed } = await seedFixturePost(t);
    const cancelled = await addPost(t, fixture, "cancelled_post");
    const completed = await addPost(t, fixture, "completed_post");
    const now = Date.now();
    for (const id of [disputed, cancelled, completed]) await verifyAt(t, id, now - day);
    await seedDispute(t, fixture);
    await t.run(async (ctx) => {
      for (const [postId, status] of [
        [cancelled, "cancelled"],
        [completed, "completed"],
      ] as const) {
        const post = await ctx.db.get("posts", postId);
        const submission = await ctx.db.get("submissions", post!.submissionId);
        await ctx.db.patch("assignments", submission!.assignmentId, { status });
      }
    });

    const result = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );

    expect(result.page.map((post) => post.postId).sort()).toEqual([disputed, completed].sort());
  });

  test("after the campaign ends the earnings safety window still moves with `now`", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedFixturePost(t);
    const now = Date.now();
    await verifyAt(t, postId, now - 10 * day);
    await t.run(async (ctx) => {
      const post = (await ctx.db.get("posts", postId))!;
      await ctx.db.patch("campaigns", post.campaignId, { status: "closed" });
    });

    const current = await t.run((ctx) =>
      listEarningPosts(ctx, now, { numItems: 10, cursor: null }),
    );
    expect(current.page).toEqual([await earning(t, postId)]);

    const later = await t.run(
      async (ctx) => await listEarningPosts(ctx, now + 23 * day, { numItems: 10, cursor: null }),
    );

    expect(later.page).toEqual([]);
  });

  test("replacement and reverification after closure cannot restart an expired collection window", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId, campaignId } = await seedFixturePost(t);
    const firstVerifiedAt = Date.now() - 33 * day;
    await verifyAt(t, postId, firstVerifiedAt);
    await t.run((ctx) =>
      ctx.db.patch("campaigns", campaignId, { status: "closed", closedAt: Date.now() }),
    );
    await t.run((ctx) => unverifyPost(ctx, postId));
    const replacementId = await replaceFixturePost(t, fixture, postId);

    const replacement = await t.run((ctx) =>
      verifyPost(ctx, replacementId, { postedAt: Date.now() }),
    );
    expect(replacement.firstVerifiedAt).toBe(firstVerifiedAt);
    expect(await t.run((ctx) => ctx.db.query("deliverableEarnings").take(10))).toMatchObject([
      { postId, startedAt: firstVerifiedAt, endsAt: firstVerifiedAt + 30 * day },
    ]);
    const result = await t.run((ctx) =>
      listEarningPosts(ctx, Date.now(), { numItems: 10, cursor: null }),
    );
    expect(result.page).toEqual([]);
  });

  test("pages through every post in the window exactly once", async () => {
    const t = convexTest(schema, modules);
    const { fixture, postId } = await seedFixturePost(t);
    const second = await addPost(t, fixture, "second_creator");
    const third = await addPost(t, fixture, "third_creator");
    const now = Date.now();
    for (const id of [postId, second, third]) await verifyAt(t, id, now - day);

    const first = await t.run(
      async (ctx) => await listEarningPosts(ctx, now, { numItems: 2, cursor: null }),
    );
    const next = await t.run(
      async (ctx) =>
        await listEarningPosts(ctx, now, { numItems: 2, cursor: first.continueCursor }),
    );

    expect(first.isDone).toBe(false);
    expect(next.isDone).toBe(true);
    expect(new Set([...first.page, ...next.page].map((post) => post.postId))).toEqual(
      new Set([postId, second, third]),
    );
  });
});
