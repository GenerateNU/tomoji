/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { createCampaign } from "../models/campaigns";
import { ASSIGNMENT_LIMIT } from "../models/campaignCreators";
import { createOpportunity } from "../models/opportunities";
import {
  campaignArgs,
  expectApiError,
  opportunityArgs,
  seedAssignment,
  seedAssignmentFixture,
  seedCreatorId,
  seedOpportunity,
  seedPayout,
  seedPost,
  seedUser,
  seedWrongOrgCaller,
  type TestConvex,
} from "./helpers";

const modules = import.meta.glob("../**/*.ts");

/** Adds a second opportunity to the fixture's campaign. */
async function seedSecondOpportunity(
  t: TestConvex,
  fixture: Awaited<ReturnType<typeof seedAssignmentFixture>>,
  campaignId: Id<"campaigns">,
) {
  return await t.run(
    async (ctx) =>
      await createOpportunity(
        ctx,
        fixture.membership,
        opportunityArgs(campaignId, { title: "Second opportunity" }),
      ),
  );
}

async function campaignIdOf(t: TestConvex, assignmentId: Id<"assignments">) {
  return await t.run(async (ctx) => {
    const assignment = await ctx.db.get("assignments", assignmentId);
    if (assignment === null) throw new Error("expected seeded assignment");
    return assignment.campaignId;
  });
}

/** Seeds an active assignment for `creatorId` on a new opportunity in the campaign. */
async function seedExtraAssignment(
  t: TestConvex,
  fixture: Awaited<ReturnType<typeof seedAssignmentFixture>>,
  campaignId: Id<"campaigns">,
  creatorId: Id<"creators">,
  title: string,
) {
  const opportunityId = await t.run(
    async (ctx) =>
      await createOpportunity(ctx, fixture.membership, opportunityArgs(campaignId, { title })),
  );
  return await seedAssignment(t, {
    opportunityId,
    creatorId,
    status: "active",
  });
}

/** Seeds an active post and records its synced like count, if any. */
async function seedPostWithLikes(
  t: TestConvex,
  assignmentId: Id<"assignments">,
  likes: number | undefined,
) {
  const postId = await seedPost(t, assignmentId);
  if (likes !== undefined) {
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { likes });
    });
  }
  return postId;
}

describe("assignments.listCampaignCreators", () => {
  test("summarizes a creator with their opportunity breakdown, post count and total earnings", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedUser(t, {
      subject: "fixture-creator",
      firstName: "Ada",
      lastName: "Lovelace",
    });
    const firstPost = await seedPost(t, fixture.assignmentId);
    const postId = await seedPost(t, fixture.assignmentId);
    await seedPayout(t, fixture.assignmentId, {
      postId: firstPost,
      amount: 10_000,
      approvalStatus: "pending",
    });
    await seedPayout(t, fixture.assignmentId, {
      postId,
      amount: 5_000,
      approvalStatus: "approved",
    });
    const campaignId = await campaignIdOf(t, fixture.assignmentId);
    const opportunity = await t.run(async (ctx) => {
      const assignment = await ctx.db.get("assignments", fixture.assignmentId);
      return await ctx.db.get("opportunities", assignment!.opportunityId);
    });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result).toEqual({
      rows: [
        {
          creatorId: fixture.creatorId,
          creatorName: "Ada Lovelace",
          posts: 2,
          earnings: 15_000,
          avgLikes: null,
          opportunities: [
            {
              assignmentId: fixture.assignmentId,
              opportunityId: opportunity!._id,
              opportunityTitle: opportunity!.title,
              status: "active",
              posts: 2,
              earnings: 15_000,
            },
          ],
        },
      ],
      isCapped: false,
    });
  });

  test("omits assignments still awaiting terms but keeps cancelled ones with their earnings", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, { status: "cancelled" });
    const { opportunityId } = await t.run(async (ctx) => {
      const assignment = await ctx.db.get("assignments", fixture.assignmentId);
      return { opportunityId: assignment!.opportunityId };
    });
    const pendingCreator = await seedCreatorId(t, "terms-pending-creator");
    await seedAssignment(t, {
      opportunityId,
      creatorId: pendingCreator,
      status: "termsPending",
    });
    await seedPayout(t, fixture.assignmentId, { amount: 7_500 });
    const campaignId = await campaignIdOf(t, fixture.assignmentId);

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([
      {
        earnings: 7_500,
        opportunities: [
          {
            assignmentId: fixture.assignmentId,
            status: "cancelled",
            earnings: 7_500,
          },
        ],
      },
    ]);
  });

  test("includes completed assignments", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t, { status: "completed" });
    const campaignId = await campaignIdOf(t, fixture.assignmentId);

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([
      {
        posts: 0,
        earnings: 0,
        opportunities: [{ status: "completed", posts: 0, earnings: 0 }],
      },
    ]);
  });

  test("counts only active posts that have not been removed", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    await seedPost(t, fixture.assignmentId);
    const inactive = await seedPost(t, fixture.assignmentId);
    const removed = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", inactive, { isActive: false });
      await ctx.db.patch("posts", removed, { removedAt: Date.now() });
    });
    const campaignId = await campaignIdOf(t, fixture.assignmentId);

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([{ posts: 1, opportunities: [{ posts: 1 }] }]);
  });

  test("does not leak posts or payouts from another campaign of the same company", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await campaignIdOf(t, fixture.assignmentId);
    const otherCampaignId = await t.run(
      async (ctx) =>
        await createCampaign(ctx, {
          companyId: fixture.membership.companyId,
          createdBy: fixture.membership._id,
          ...campaignArgs(),
        }),
    );
    const otherOpportunityId = await t.run(
      async (ctx) =>
        await createOpportunity(ctx, fixture.membership, opportunityArgs(otherCampaignId)),
    );
    const otherAssignmentId = await seedAssignment(t, {
      opportunityId: otherOpportunityId,
      creatorId: fixture.creatorId,
      status: "active",
    });
    const otherPost = await seedPost(t, otherAssignmentId);
    await seedPayout(t, otherAssignmentId, {
      postId: otherPost,
      amount: 90_000,
    });
    const post = await seedPost(t, fixture.assignmentId);
    await seedPayout(t, fixture.assignmentId, { postId: post, amount: 2_000 });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([
      {
        creatorId: fixture.creatorId,
        posts: 1,
        earnings: 2_000,
        opportunities: [{ assignmentId: fixture.assignmentId, posts: 1, earnings: 2_000 }],
      },
    ]);
    expect(result.rows[0].opportunities).toHaveLength(1);
  });

  test("groups a creator's opportunities into one row with a breakdown", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await campaignIdOf(t, fixture.assignmentId);
    const secondOpportunityId = await seedSecondOpportunity(t, fixture, campaignId);
    const secondAssignmentId = await seedAssignment(t, {
      opportunityId: secondOpportunityId,
      creatorId: fixture.creatorId,
      status: "active",
    });
    const inactivePost = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", inactivePost, { isActive: false });
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: inactivePost,
      amount: 1_000,
    });
    const secondPost = await seedPost(t, secondAssignmentId);
    await seedPayout(t, secondAssignmentId, {
      postId: secondPost,
      amount: 4_000,
    });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      creatorId: fixture.creatorId,
      posts: 1,
      earnings: 5_000,
    });
    expect(result.rows[0].opportunities).toMatchObject([
      {
        assignmentId: secondAssignmentId,
        opportunityId: secondOpportunityId,
        opportunityTitle: "Second opportunity",
        posts: 1,
        earnings: 4_000,
      },
      {
        assignmentId: fixture.assignmentId,
        opportunityTitle: "Moisturizer launch video",
        posts: 0,
        earnings: 1_000,
      },
    ]);
  });

  test("orders a creator's opportunities by earnings, then newest assignment first", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await campaignIdOf(t, fixture.assignmentId);
    const oldest = fixture.assignmentId;
    const top = await seedExtraAssignment(t, fixture, campaignId, fixture.creatorId, "Top");
    const newest = await seedExtraAssignment(t, fixture, campaignId, fixture.creatorId, "Newest");
    await seedPayout(t, oldest, { amount: 2_000 });
    await seedPayout(t, top, { amount: 5_000 });
    await seedPayout(t, newest, { amount: 2_000 });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].opportunities.map((entry) => entry.assignmentId)).toEqual([
      top,
      newest,
      oldest,
    ]);
  });

  test("ranks a creator by combined earnings across opportunities", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await campaignIdOf(t, fixture.assignmentId);
    const splitCreator = fixture.creatorId;
    const soloCreator = await seedCreatorId(t, "solo-creator");
    const secondOpportunityId = await seedSecondOpportunity(t, fixture, campaignId);
    const splitSecond = await seedAssignment(t, {
      opportunityId: secondOpportunityId,
      creatorId: splitCreator,
      status: "active",
    });
    const solo = await seedAssignment(t, {
      opportunityId: secondOpportunityId,
      creatorId: soloCreator,
      status: "active",
    });
    await seedPayout(t, fixture.assignmentId, { amount: 3_000 });
    await seedPayout(t, splitSecond, { amount: 3_000 });
    await seedPayout(t, solo, { amount: 5_000 });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows.map((row) => row.creatorId)).toEqual([splitCreator, soloCreator]);
    expect(result.rows.map((row) => row.earnings)).toEqual([6_000, 5_000]);
  });

  test("orders rows by earnings descending", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "order-owner",
    });
    const earnings = [2_000, 9_000, 5_000];
    const creatorIds: Id<"creators">[] = [];
    for (const [index, amount] of earnings.entries()) {
      const creatorId = await seedCreatorId(t, `order-creator-${index}`);
      const assignmentId = await seedAssignment(t, {
        opportunityId,
        creatorId,
        status: "active",
      });
      await seedPayout(t, assignmentId, { amount });
      creatorIds.push(creatorId);
    }

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows.map((row) => row.creatorId)).toEqual([
      creatorIds[1],
      creatorIds[2],
      creatorIds[0],
    ]);
  });

  test("breaks earnings ties with the newest assignment first", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "tie-owner",
    });
    const older = await seedCreatorId(t, "tie-creator-a");
    const newer = await seedCreatorId(t, "tie-creator-b");
    await seedAssignment(t, {
      opportunityId,
      creatorId: older,
      status: "active",
    });
    await seedAssignment(t, {
      opportunityId,
      creatorId: newer,
      status: "active",
    });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows.map((row) => row.creatorId)).toEqual([newer, older]);
  });

  describe("average likes", () => {
    test("averages synced likes and ignores posts that have none", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      await seedPostWithLikes(t, fixture.assignmentId, 10);
      await seedPostWithLikes(t, fixture.assignmentId, 20);
      await seedPostWithLikes(t, fixture.assignmentId, undefined);

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      expect(result.rows).toMatchObject([{ posts: 3, avgLikes: 15 }]);
    });

    test("is null when posts exist but none have synced likes", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      await seedPostWithLikes(t, fixture.assignmentId, undefined);

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      expect(result.rows).toMatchObject([{ posts: 1, avgLikes: null }]);
    });

    test("counts a post with zero likes as synced", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      await seedPostWithLikes(t, fixture.assignmentId, 0);
      await seedPostWithLikes(t, fixture.assignmentId, 30);

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      expect(result.rows).toMatchObject([{ avgLikes: 15 }]);
    });

    test("excludes inactive and removed posts", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      await seedPostWithLikes(t, fixture.assignmentId, 10);
      const inactive = await seedPostWithLikes(t, fixture.assignmentId, 1_000);
      const removed = await seedPostWithLikes(t, fixture.assignmentId, 5_000);
      await t.run(async (ctx) => {
        await ctx.db.patch("posts", inactive, { isActive: false });
        await ctx.db.patch("posts", removed, { removedAt: Date.now() });
      });

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      expect(result.rows).toMatchObject([{ posts: 1, avgLikes: 10 }]);
    });

    test("averages across all of a creator's opportunities", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      const second = await seedExtraAssignment(
        t,
        fixture,
        campaignId,
        fixture.creatorId,
        "Second opportunity",
      );
      await seedPostWithLikes(t, fixture.assignmentId, 10);
      await seedPostWithLikes(t, second, 30);

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      expect(result.rows).toMatchObject([{ posts: 2, avgLikes: 20 }]);
    });

    test("is not shared between creators", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      const otherCreator = await seedCreatorId(t, "other-liked-creator");
      const otherAssignment = await seedExtraAssignment(
        t,
        fixture,
        campaignId,
        otherCreator,
        "Other opportunity",
      );
      await seedPostWithLikes(t, fixture.assignmentId, 10);
      await seedPostWithLikes(t, otherAssignment, 50);

      const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      });

      const likes = new Map(result.rows.map((row) => [row.creatorId, row.avgLikes]));
      expect(likes.get(fixture.creatorId)).toBe(10);
      expect(likes.get(otherCreator)).toBe(50);
    });
  });

  test("falls back to the email when the creator has no name", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "name-owner",
    });
    const creatorId = await seedCreatorId(t, "nameless");
    await seedUser(t, {
      subject: "nameless",
      firstName: "",
      lastName: "",
      email: "n@example.com",
    });
    await seedAssignment(t, { opportunityId, creatorId, status: "active" });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([{ creatorName: "n@example.com" }]);
  });

  test("returns an empty roster for a campaign without assignments", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, asCompany } = await seedOpportunity(t, {
      subject: "empty-owner",
    });

    expect(
      await asCompany.query(api.assignments.listCampaignCreators, {
        campaignId,
      }),
    ).toEqual({
      rows: [],
      isCapped: false,
    });
  });

  test("caps the roster and flags it when assignments exceed the limit", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "cap-owner",
    });
    const creatorId = await seedCreatorId(t, "cap-creator");
    await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", opportunityId);
      for (let i = 0; i < ASSIGNMENT_LIMIT + 1; i++) {
        await ctx.db.insert("assignments", {
          companyId: opportunity!.companyId,
          campaignId,
          opportunityId,
          creatorId,
          fixedFeeCents: 10_000,
          cpmRateCents: 500,
          paymentCapCents: 25_000,
          usesAiReview: true,
          status: "active",
        });
      }
    });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].opportunities).toHaveLength(ASSIGNMENT_LIMIT);
    expect(result.isCapped).toBe(true);
  });

  test("caps across multiple creators", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "multi-cap-owner",
    });
    const creatorIds = [
      await seedCreatorId(t, "multi-cap-a"),
      await seedCreatorId(t, "multi-cap-b"),
    ];
    const insertedIds = await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", opportunityId);
      const ids: Id<"assignments">[] = [];
      for (let i = 0; i < ASSIGNMENT_LIMIT + 1; i++) {
        ids.push(
          await ctx.db.insert("assignments", {
            companyId: opportunity!.companyId,
            campaignId,
            opportunityId,
            creatorId: creatorIds[i % creatorIds.length],
            fixedFeeCents: 10_000,
            cpmRateCents: 500,
            paymentCapCents: 25_000,
            usesAiReview: true,
            status: "active",
          }),
        );
      }
      return ids;
    });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    const returnedIds = result.rows.flatMap((row) => row.opportunities.map((o) => o.assignmentId));
    expect(result.isCapped).toBe(true);
    expect(result.rows).toHaveLength(creatorIds.length);
    expect(returnedIds).toHaveLength(ASSIGNMENT_LIMIT);
    expect(returnedIds).not.toContain(insertedIds[0]);
    expect(returnedIds).toContain(insertedIds[insertedIds.length - 1]);
    for (const row of result.rows) {
      expect(row.opportunities.length).toBeGreaterThanOrEqual(1);
    }
  });

  test("does not flag a roster that exactly fills the limit", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "exact-owner",
    });
    const creatorId = await seedCreatorId(t, "exact-creator");
    await t.run(async (ctx) => {
      const opportunity = await ctx.db.get("opportunities", opportunityId);
      for (let i = 0; i < ASSIGNMENT_LIMIT; i++) {
        await ctx.db.insert("assignments", {
          companyId: opportunity!.companyId,
          campaignId,
          opportunityId,
          creatorId,
          fixedFeeCents: 10_000,
          cpmRateCents: 500,
          paymentCapCents: 25_000,
          usesAiReview: true,
          status: "active",
        });
      }
    });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].opportunities).toHaveLength(ASSIGNMENT_LIMIT);
    expect(result.isCapped).toBe(false);
  });

  describe("authorization", () => {
    test("treats another company's campaign as not found", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      const asOutsider = await seedUser(t, {
        subject: "other-company",
        org: { id: "org_outside" },
      });

      await expectApiError(
        () =>
          asOutsider.query(api.assignments.listCampaignCreators, {
            campaignId,
          }),
        "not_found",
      );
    });

    test("treats a deleted campaign as not found", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      await t.run(async (ctx) => {
        await ctx.db.delete("campaigns", campaignId);
      });

      await expectApiError(
        () =>
          fixture.asCompany.query(api.assignments.listCampaignCreators, {
            campaignId,
          }),
        "not_found",
      );
    });

    test("rejects a creator caller", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);

      await expectApiError(
        () =>
          fixture.asCreator.query(api.assignments.listCampaignCreators, {
            campaignId,
          }),
        "forbidden",
      );
    });

    test("rejects an identity claiming an organization the user does not belong to", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);
      const asWrongOrg = await seedWrongOrgCaller(t);

      await expectApiError(
        () =>
          asWrongOrg.query(api.assignments.listCampaignCreators, {
            campaignId,
          }),
        "forbidden",
      );
    });

    test("rejects a signed-out caller", async () => {
      const t = convexTest(schema, modules);
      const fixture = await seedAssignmentFixture(t);
      const campaignId = await campaignIdOf(t, fixture.assignmentId);

      await expectApiError(
        () => t.query(api.assignments.listCampaignCreators, { campaignId }),
        "not_authenticated",
      );
    });
  });
});
