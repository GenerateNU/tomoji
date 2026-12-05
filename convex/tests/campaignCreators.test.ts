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

describe("assignments.listCampaignCreators", () => {
  test("summarizes an assignment with its creator, opportunity, post count and total earnings", async () => {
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
          assignmentId: fixture.assignmentId,
          creatorId: fixture.creatorId,
          creatorName: "Ada Lovelace",
          opportunityId: opportunity!._id,
          opportunityTitle: opportunity!.title,
          status: "active",
          posts: 2,
          earnings: 15_000,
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
        assignmentId: fixture.assignmentId,
        status: "cancelled",
        earnings: 7_500,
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

    expect(result.rows).toMatchObject([{ status: "completed", posts: 0, earnings: 0 }]);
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

    expect(result.rows).toMatchObject([{ posts: 1 }]);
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
    await seedPayout(t, otherAssignmentId, { postId: otherPost, amount: 90_000 });
    const post = await seedPost(t, fixture.assignmentId);
    await seedPayout(t, fixture.assignmentId, { postId: post, amount: 2_000 });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toMatchObject([
      { assignmentId: fixture.assignmentId, posts: 1, earnings: 2_000 },
    ]);
  });

  test("lists the same creator once per opportunity with separate totals", async () => {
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
    await seedPayout(t, fixture.assignmentId, { postId: inactivePost, amount: 1_000 });
    const secondPost = await seedPost(t, secondAssignmentId);
    await seedPayout(t, secondAssignmentId, { postId: secondPost, amount: 4_000 });

    const result = await fixture.asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows).toHaveLength(2);
    expect(result.rows).toMatchObject([
      {
        assignmentId: secondAssignmentId,
        creatorId: fixture.creatorId,
        posts: 1,
        earnings: 4_000,
      },
      {
        assignmentId: fixture.assignmentId,
        creatorId: fixture.creatorId,
        posts: 0,
        earnings: 1_000,
      },
    ]);
  });

  test("orders rows by earnings descending", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "order-owner",
    });
    const earnings = [2_000, 9_000, 5_000];
    const assignmentIds: Id<"assignments">[] = [];
    for (const [index, amount] of earnings.entries()) {
      const creatorId = await seedCreatorId(t, `order-creator-${index}`);
      const assignmentId = await seedAssignment(t, {
        opportunityId,
        creatorId,
        status: "active",
      });
      await seedPayout(t, assignmentId, { amount });
      assignmentIds.push(assignmentId);
    }

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows.map((row) => row.assignmentId)).toEqual([
      assignmentIds[1],
      assignmentIds[2],
      assignmentIds[0],
    ]);
  });

  test("breaks earnings ties with the newest assignment first", async () => {
    const t = convexTest(schema, modules);
    const { campaignId, opportunityId, asCompany } = await seedOpportunity(t, {
      subject: "tie-owner",
    });
    const older = await seedAssignment(t, {
      opportunityId,
      creatorId: await seedCreatorId(t, "tie-creator-a"),
      status: "active",
    });
    const newer = await seedAssignment(t, {
      opportunityId,
      creatorId: await seedCreatorId(t, "tie-creator-b"),
      status: "active",
    });

    const result = await asCompany.query(api.assignments.listCampaignCreators, {
      campaignId,
    });

    expect(result.rows.map((row) => row.assignmentId)).toEqual([newer, older]);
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

    expect(result.rows).toHaveLength(ASSIGNMENT_LIMIT);
    expect(result.isCapped).toBe(true);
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

    expect(result.rows).toHaveLength(ASSIGNMENT_LIMIT);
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
