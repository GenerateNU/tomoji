/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import { getPostSummary } from "../../models/postSummaries";
import schema from "../../schema";
import {
  expectApiError,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedPost,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

const DAY = 86_400_000;
const FROM = Date.UTC(2026, 10, 1);
const PREVIOUS_FROM = Date.UTC(2026, 9, 1);

async function setup() {
  const t = convexTest(schema, modules);
  const fixture = await seedAssignmentFixture(t);
  return { t, fixture, creatorId: fixture.creatorId };
}

/** A post on its own assignment, so one creator can have several. */
async function seedPostWith(
  t: TestConvex,
  base: { assignmentId: Id<"assignments">; creatorId: Id<"creators"> },
  fields: Partial<Pick<Doc<"posts">, "postedAt" | "views" | "likes" | "isVerified" | "isActive">>,
  status: Doc<"assignments">["status"] = "completed",
) {
  const opportunityId = await t.run(
    async (ctx) => (await ctx.db.get("assignments", base.assignmentId))!.opportunityId,
  );
  const assignmentId = await seedAssignment(t, {
    opportunityId,
    creatorId: base.creatorId,
    status,
  });
  const postId = await seedPost(t, assignmentId);
  await t.run((ctx) => ctx.db.patch("posts", postId, fields));
  return postId;
}

describe("getPostSummary", () => {
  test("averages views and likes per post that went live in each period", async () => {
    const { t, fixture, creatorId } = await setup();
    const base = { assignmentId: fixture.assignmentId, creatorId };
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 1_000, likes: 100 });
    await seedPostWith(t, base, { postedAt: FROM + 2 * DAY, views: 3_000, likes: 301 }, "active");
    await seedPostWith(t, base, { postedAt: FROM - DAY, views: 500, likes: 50 });
    await seedPostWith(t, base, { postedAt: PREVIOUS_FROM - DAY, views: 9_000, likes: 900 });

    const summary = await t.run((ctx) =>
      getPostSummary(ctx, creatorId, { from: FROM, previousFrom: PREVIOUS_FROM }),
    );

    expect(summary).toEqual({
      current: { posts: 2, averageViews: 2_000, averageLikes: 201 },
      previous: { posts: 1, averageViews: 500, averageLikes: 50 },
      isPartial: false,
    });
  });

  test("leaves out unverified and replaced posts, and other creators' posts", async () => {
    const { t, fixture, creatorId } = await setup();
    const base = { assignmentId: fixture.assignmentId, creatorId };
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 1_000, likes: 10 });
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 50_000, isVerified: false });
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 70_000, isActive: false });
    const otherCreatorId = await seedCreatorId(t, "other_creator");
    await seedPostWith(
      t,
      { assignmentId: fixture.assignmentId, creatorId: otherCreatorId },
      { postedAt: FROM + DAY, views: 90_000 },
    );

    const summary = await t.run((ctx) =>
      getPostSummary(ctx, creatorId, { from: FROM, previousFrom: null }),
    );

    expect(summary.current).toEqual({ posts: 1, averageViews: 1_000, averageLikes: 10 });
    expect(summary.previous).toBeNull();
  });

  // A post X hasn't been read for yet has no counts; it shouldn't pull the average to zero.
  test("averages only the posts that have each count", async () => {
    const { t, fixture, creatorId } = await setup();
    const base = { assignmentId: fixture.assignmentId, creatorId };
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 4_000, likes: 40 });
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: undefined, likes: undefined });

    const summary = await t.run((ctx) =>
      getPostSummary(ctx, creatorId, { from: FROM, previousFrom: null }),
    );

    expect(summary.current).toEqual({ posts: 2, averageViews: 4_000, averageLikes: 40 });
  });

  test("a period without posts has no averages", async () => {
    const { t, creatorId } = await setup();
    const summary = await t.run((ctx) =>
      getPostSummary(ctx, creatorId, { from: FROM, previousFrom: PREVIOUS_FROM }),
    );
    expect(summary).toEqual({
      current: { posts: 0, averageViews: null, averageLikes: null },
      previous: { posts: 0, averageViews: null, averageLikes: null },
      isPartial: false,
    });
  });

  test("rejects a previous period that doesn't start before `from`", async () => {
    const { t, creatorId } = await setup();
    await expectApiError(
      () => t.run((ctx) => getPostSummary(ctx, creatorId, { from: FROM, previousFrom: FROM })),
      "invalid_state",
      "summary_range_invalid",
    );
  });
});

describe("posts.summary", () => {
  test("is for creators, about their own posts", async () => {
    const { t, fixture } = await setup();
    const base = { assignmentId: fixture.assignmentId, creatorId: fixture.creatorId };
    await seedPostWith(t, base, { postedAt: FROM + DAY, views: 1_200, likes: 12 });

    expect(
      await fixture.asCreator.query(api.posts.summary, { from: FROM, previousFrom: null }),
    ).toMatchObject({ current: { posts: 1, averageViews: 1_200, averageLikes: 12 } });
    await expectApiError(
      () => fixture.asCompany.query(api.posts.summary, { from: FROM, previousFrom: null }),
      "forbidden",
    );
  });
});
