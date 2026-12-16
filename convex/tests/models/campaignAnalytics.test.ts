/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { getCampaignAnalyticsOverview } from "../../models/campaignAnalytics";
import schema from "../../schema";
import {
  expectApiError,
  seedAssignmentFixture,
  seedCampaign,
  seedPayout,
  seedPost,
  type TestConvex,
} from "../helpers";

const modules = import.meta.glob("../../**/*.ts");
const DAY = 86_400_000;
const START = Date.UTC(2026, 10, 2); // Monday, UTC.

async function setup(role: "member" | "admin" = "member") {
  const t = convexTest(schema, modules);
  const fixture = await seedAssignmentFixture(t, {}, role);
  const postId = await seedPost(t, fixture.assignmentId);
  const assignment = await t.run(async (ctx) => {
    await ctx.db.patch("posts", postId, { postedAt: START - DAY, firstVerifiedAt: START - DAY });
    const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
    await ctx.db.patch("campaigns", assignment.campaignId, { status: "open", endsAt: undefined });
    return assignment;
  });
  return { t, fixture, postId, assignment, campaignId: assignment.campaignId };
}

async function snapshot(
  t: TestConvex,
  postId: Id<"posts">,
  observedAt: number,
  metrics: Partial<Record<"views" | "likes" | "comments" | "reposts" | "quotes", number>>,
) {
  await t.run((ctx) =>
    ctx.db.insert("postMetricSnapshots", {
      postId,
      observedAt,
      receivedAt: observedAt,
      sourceKey: `snapshot:${observedAt}`,
      ...metrics,
    }),
  );
}

describe("campaign Analytics overview", () => {
  test.each([
    { status: "open", endsAt: undefined, closedAt: undefined },
    {
      status: "paused",
      endsAt: START + DAY,
      closedAt: undefined,
    },
    { status: "open", endsAt: START - DAY, closedAt: undefined },
    { status: "closed", endsAt: START + DAY, closedAt: START },
    { status: "closed", endsAt: START, closedAt: START + DAY },
    { status: "closed", endsAt: undefined, closedAt: undefined },
  ] as const)(
    "uses post verification windows for $status campaigns regardless of campaign dates",
    async ({ status, endsAt, closedAt }) => {
      const { t, fixture, campaignId } = await setup();
      await t.run((ctx) => ctx.db.patch("campaigns", campaignId, { status, endsAt, closedAt }));
      const result = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
      expect(result).toMatchObject({ trackingStopped: false, trackingEndsAt: START + 31 * DAY });
    },
  );

  test("uses the latest eligible post window without extending other posts", async () => {
    const { t, fixture, campaignId, postId } = await setup();
    const laterPostId = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "closed", closedAt: START });
      await ctx.db.patch("posts", laterPostId, { firstVerifiedAt: START + 10 * DAY });
    });
    expect(
      await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId }),
    ).toMatchObject({
      trackingStopped: false,
      trackingEndsAt: START + 42 * DAY,
    });
    for (const [id, end] of [
      [postId, START + 31 * DAY],
      [laterPostId, START + 42 * DAY],
    ] as const) {
      expect(
        await fixture.asCompany.query(api.campaignAnalytics.getPost, {
          campaignId,
          postId: id,
          from: START,
          to: START + DAY,
        }),
      ).toMatchObject({ trackingStopped: false, trackingEndsAt: end });
    }
  });

  test("keeps successful historical payments while only current verified posts contribute metrics", async () => {
    const t = convexTest(schema, modules);
    const fixture = await seedAssignmentFixture(t);
    const current = await seedPost(t, fixture.assignmentId);
    const replaced = await seedPost(t, fixture.assignmentId);
    const unverified = await seedPost(t, fixture.assignmentId);
    const campaignId = await t.run(async (ctx) => {
      await ctx.db.patch("posts", current, {
        views: 500,
        likes: 10,
        comments: 2,
        reposts: 3,
        quotes: 1,
      });
      await ctx.db.patch("posts", replaced, { isActive: false, views: 9_000 });
      await ctx.db.patch("posts", unverified, { isVerified: false, views: 8_000 });
      return (await ctx.db.get("assignments", fixture.assignmentId))!.campaignId;
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: replaced,
      amount: 2_000,
      paymentStatus: "transferred",
      transferredAt: 10,
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: current,
      amount: 3_000,
      paymentStatus: "transferred",
      transferredAt: 20,
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: current,
      amount: 99_000,
      paymentStatus: "needsAttention",
    });

    const result = await t.run((ctx) =>
      getCampaignAnalyticsOverview(ctx, fixture.membership.companyId, campaignId),
    );
    expect(result.spentAmount).toBe(5_000);
    expect(result.postCount).toBe(1);
    expect(result.metrics).toEqual({ views: 500, likes: 10, comments: 2, reposts: 3, quotes: 1 });
    expect(result.baseAmount).toBeNull();
    expect(result.cpmAmount).toBeNull();
    expect(result.opportunities[0].spentAmount).toBe(5_000);
    expect(result.isPartial).toBe(false);
  });
  // Seeding 1,200 distinct parent chains and exercising three bounded reads takes
  // longer on CI runners; Convex transaction limits remain enabled for every read.
  test("keeps the full capped overview within Convex transaction limits across distinct parents", async () => {
    const t = convexTest({ schema, modules, transactionLimits: true });
    const fixture = await seedAssignmentFixture(t);
    const campaignId = await t.run(async (ctx) => {
      const template = (await ctx.db.get("assignments", fixture.assignmentId))!;
      const opportunity = (await ctx.db.get("opportunities", template.opportunityId))!;
      const { companyId, campaignId } = template;
      // Historical payments and current posts deliberately share no parents. This
      // catches join fan-out that repeated payouts on one assignment would hide.
      for (let index = 0; index < 1_200; index++) {
        const userId = await ctx.db.insert("users", {
          workosId: `analytics-budget-${index}`,
          firstName: `Creator ${index}`,
          lastName: "",
          email: `analytics-budget-${index}@example.test`,
          role: "creator",
          isActive: true,
        });
        const creatorId = await ctx.db.insert("creators", { userId });
        const opportunityId = await ctx.db.insert("opportunities", {
          companyId,
          campaignId,
          createdBy: opportunity.createdBy,
          title: `Opportunity ${index}`,
          description: "",
          isGated: false,
          usesAiReviewDefault: false,
          maxSlots: 1,
          numFilledSlots: 1,
          deadline: START,
          status: "closed",
          fixedFeeCents: 100,
          cpmRateCents: 100,
          paymentCapCents: 1_000,
          contentRequirements: "",
          reviewPolicy: "",
        });
        const assignmentId = await ctx.db.insert("assignments", {
          companyId,
          campaignId,
          opportunityId,
          creatorId,
          fixedFeeCents: 100,
          cpmRateCents: 100,
          paymentCapCents: 1_000,
          usesAiReview: false,
          status: "completed",
        });
        const deliverableId = await ctx.db.insert("deliverables", {
          opportunityId,
          createdBy: opportunity.createdBy,
          title: "Post",
          description: "",
        });
        const submissionId = await ctx.db.insert("submissions", {
          assignmentId,
          deliverableId,
          draftDescription: "",
          usesAiReview: false,
          status: "approved",
          reviewerType: "ai",
          reviewedAt: START,
        });
        const postId = await ctx.db.insert("posts", {
          campaignId,
          submissionId,
          url: `https://x.com/i/status/${index}`,
          xPostId: String(index),
          isActive: index >= 1_000,
          isVerified: true,
          postedAt: START,
          firstVerifiedAt: START,
          views: 100,
          likes: 1,
          comments: 1,
          reposts: 1,
          quotes: 1,
          viewsUpdatedAt: START,
          engagementUpdatedAt: { likes: START + 1 },
        });
        if (index < 1_000)
          await ctx.db.insert("payouts", {
            companyId,
            campaignId,
            assignmentId,
            creatorId,
            postId,
            deliverableId,
            sourceKey: `payment-${index}`,
            amount: 100,
            currency: "usd",
            reviewRequestedAt: START,
            approvalDueAt: START + DAY,
            approvalStatus: "approved",
            paymentStatus: "transferred",
            transferredAt: START + DAY,
          });
      }
      return campaignId;
    });
    const result = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(result).toMatchObject({
      spentAmount: 100_000,
      postCount: 200,
      paidPostCount: 1_000,
      metrics: { views: 20_000, likes: 200, comments: 200, reposts: 200, quotes: 200 },
      updatedAt: START + 1,
      isPartial: true, // The opportunity/assignment catalogs exceed their own bounds.
    });
    expect(result.creators).toHaveLength(200);
    const listArgs = { campaignId, paginationOpts: { cursor: null, numItems: 100 } };
    const completePayments = await fixture.asCompany.query(
      api.campaignAnalytics.listPosts,
      listArgs,
    );
    expect(completePayments.page).toHaveLength(100);
    expect(completePayments.page.every((row) => row.spentAmount === 0)).toBe(true);
    await t.run(async (ctx) => {
      const payout = (await ctx.db
        .query("payouts")
        .withIndex("by_campaignId_and_paymentStatus", (q) =>
          q.eq("campaignId", campaignId).eq("paymentStatus", "transferred"),
        )
        .first())!;
      const { _id, _creationTime, ...fields } = payout;
      await ctx.db.insert("payouts", { ...fields, sourceKey: "overflow-payment" });
    });
    const cappedPayments = await fixture.asCompany.query(api.campaignAnalytics.listPosts, listArgs);
    expect(cappedPayments.isPartial).toBe(true);
    expect(cappedPayments.page).toHaveLength(100);
    expect(cappedPayments.page.every((row) => row.spentAmount === 0)).toBe(true);
  }, 15_000);
});

describe("campaign Analytics financial history", () => {
  test("uses recorded incremental payment breakdowns, not cumulative earnings or today's terms", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    const first = await seedPayout(t, assignment._id, {
      postId,
      amount: 1_200,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    const second = await seedPayout(t, assignment._id, {
      postId,
      amount: 800,
      paymentStatus: "transferred",
      transferredAt: START + DAY,
    });
    await t.run(async (ctx) => {
      const earningsId = await ctx.db.insert("deliverableEarnings", {
        assignmentId: assignment._id,
        deliverableId: fixture.deliverableId,
        postId,
        creatorId: assignment.creatorId,
        companyId: assignment.companyId,
        campaignId,
        fixedFeeCents: 1_000,
        cpmRateCents: 100,
        paymentCapCents: 10_000,
        currency: "usd",
        policyVersion: 1,
        startedAt: START,
        endsAt: START + 30 * DAY,
      });
      for (const [index, payoutId, fixed, variable] of [
        [0, first, 1_000, 200],
        [1, second, 0, 800],
      ] as const) {
        await ctx.db.insert("earningCalculations", {
          earningsId,
          assignmentId: assignment._id,
          deliverableId: fixture.deliverableId,
          postId,
          periodIndex: index,
          periodStartsAt: START + index * DAY,
          periodEndsAt: START + (index + 1) * DAY,
          isFinal: false,
          component: "combined",
          sourceKey: `calculation:${index}`,
          status: "recorded",
          fixedFeeCents: 1_000,
          cpmRateCents: 100,
          paymentCapCents: 10_000,
          currency: "usd",
          policyVersion: 1,
          calculatedAt: START,
          fixedEarnedCents: 1_000,
          variableEarnedCents: 200 + index * 800,
          newFixedCents: fixed,
          newVariableCents: variable,
          newPayoutCents: fixed + variable,
          payoutId,
        });
      }
      await ctx.db.patch("assignments", assignment._id, {
        fixedFeeCents: 999_999,
        cpmRateCents: 99_999,
      });
    });
    const result = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(result).toMatchObject({
      spentAmount: 2_000,
      baseAmount: 1_000,
      cpmAmount: 1_000,
      paidPostCount: 1,
    });
  });

  test("preserves successful payments after source post and assignment deletion", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    await seedPayout(t, assignment._id, {
      postId,
      amount: 2_345,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      await ctx.db.delete("posts", postId);
      await ctx.db.delete("assignments", assignment._id);
    });
    const result = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(result.spentAmount).toBe(2_345);
    expect(result.postCount).toBe(0);
    expect(result.opportunities.find((row) => row.id === null)).toMatchObject({
      title: "Unavailable opportunity",
      spentAmount: 2_345,
    });
  });

  test("buckets only successful transfers by UTC transfer week and flags undated history", async () => {
    const { fixture, postId, assignment, campaignId, t } = await setup();
    await seedPayout(t, assignment._id, {
      postId,
      amount: 100,
      paymentStatus: "transferred",
      transferredAt: START - 1,
    });
    await seedPayout(t, assignment._id, {
      postId,
      amount: 200,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await seedPayout(t, assignment._id, {
      postId,
      amount: 300,
      paymentStatus: "transferred",
      transferredAt: START + 7 * DAY,
    });
    await seedPayout(t, assignment._id, {
      postId,
      amount: 400,
      paymentStatus: "transferred",
      transferredAt: START + 14 * DAY,
    });
    await seedPayout(t, assignment._id, {
      postId,
      amount: 500,
      paymentStatus: "processing",
      transferredAt: START,
    });
    const range = {
      campaignId,
      from: START,
      to: START + 14 * DAY,
    };
    const result = await fixture.asCompany.query(api.campaignAnalytics.spendHistory, range);
    expect(result.points).toEqual([
      { at: START, spentAmount: 200 },
      { at: START + 7 * DAY, spentAmount: 300 },
    ]);
    expect(result.isPartial).toBe(false);
    await seedPayout(t, assignment._id, { postId, amount: 600, paymentStatus: "transferred" });
    const undated = await fixture.asCompany.query(api.campaignAnalytics.spendHistory, range);
    expect(undated).toMatchObject({
      points: [
        { at: START, spentAmount: null },
        { at: START + 7 * DAY, spentAmount: null },
      ],
      isPartial: true,
    });
    expect(
      (await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId })).spentAmount,
    ).toBe(1_600);
  });

  test("never represents a bounded financial subtotal as a complete campaign total", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    const payoutId = await seedPayout(t, assignment._id, {
      postId,
      amount: 100,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      const payout = (await ctx.db.get("payouts", payoutId))!;
      const { _id, _creationTime, ...fields } = payout;
      for (let index = 0; index < 1_000; index++)
        await ctx.db.insert("payouts", { ...fields, sourceKey: `payment:${index}` });
    });
    const overview = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(overview.isPartial).toBe(true);
    expect(overview).toMatchObject({ spentAmount: null, baseAmount: null, cpmAmount: null });
    expect(overview.opportunities).toHaveLength(1);
    expect(overview.opportunities[0]).toMatchObject({
      spentAmount: null,
      baseAmount: null,
      cpmAmount: null,
    });
    const history = await fixture.asCompany.query(api.campaignAnalytics.spendHistory, {
      campaignId,
      from: START,
      to: START + DAY,
    });
    expect(history.isPartial).toBe(true);
    expect(history.points).toEqual([{ at: START, spentAmount: null }]);
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + DAY,
    });
    expect(detail).toMatchObject({
      spentAmount: null,
      baseAmount: null,
      cpmAmount: null,
      isPartial: true,
    });
  });

  test("does not turn omitted invalid payments into zero or a financial subtotal", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    const payoutId = await seedPayout(t, assignment._id, {
      postId,
      amount: 200,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run((ctx) => ctx.db.patch("payouts", payoutId, { amount: -200 }));
    for (const validAmount of [0, 100]) {
      if (validAmount > 0)
        await seedPayout(t, assignment._id, {
          postId,
          amount: validAmount,
          paymentStatus: "transferred",
          transferredAt: START,
        });
      const overview = await fixture.asCompany.query(api.campaignAnalytics.overview, {
        campaignId,
      });
      expect(overview).toMatchObject({
        spentAmount: null,
        baseAmount: null,
        cpmAmount: null,
        isPartial: true,
      });
      expect(overview.opportunities[0]).toMatchObject({
        spentAmount: null,
        baseAmount: null,
        cpmAmount: null,
      });
      const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        campaignId,
        postId,
        from: START,
        to: START + DAY,
      });
      expect(detail).toMatchObject({
        spentAmount: null,
        baseAmount: null,
        cpmAmount: null,
        isPartial: true,
      });
      const history = await fixture.asCompany.query(api.campaignAnalytics.spendHistory, {
        campaignId,
        from: START,
        to: START + DAY,
      });
      expect(history).toMatchObject({
        points: [{ at: START, spentAmount: null }],
        isPartial: true,
      });
    }
  });

  test("keeps confirmed unpaid totals and weekly buckets at zero", async () => {
    const { fixture, postId, campaignId } = await setup();
    const overview = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(overview).toMatchObject({
      spentAmount: 0,
      baseAmount: 0,
      cpmAmount: 0,
      isPartial: false,
    });
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + DAY,
    });
    expect(detail).toMatchObject({ spentAmount: 0, baseAmount: 0, cpmAmount: 0, isPartial: false });
    const history = await fixture.asCompany.query(api.campaignAnalytics.spendHistory, {
      campaignId,
      from: START,
      to: START + 14 * DAY,
    });
    expect(history).toMatchObject({
      points: [
        { at: START, spentAmount: 0 },
        { at: START + 7 * DAY, spentAmount: 0 },
      ],
      isPartial: false,
    });
  });

  test("keeps truncated post spend unknown and sorts it after proven zero spend", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    const unpaidPostId = await seedPost(t, assignment._id);
    const newerPaidPostId = await seedPost(t, assignment._id);
    const payoutId = await seedPayout(t, assignment._id, {
      postId,
      amount: 10_000,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await seedPayout(t, assignment._id, { postId: unpaidPostId, paymentStatus: "processing" });
    const complete = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
      campaignId,
      sort: "spent",
      direction: "desc",
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(complete.isPartial).toBe(false);
    expect(complete.page[0]).toMatchObject({ id: postId, spentAmount: 10_000 });
    expect(complete.page.find((row) => row.id === unpaidPostId)?.spentAmount).toBe(0);
    await t.run(async (ctx) => {
      const payout = (await ctx.db.get("payouts", payoutId))!;
      const { _id, _creationTime, ...fields } = payout;
      for (let index = 0; index < 1_000; index++)
        await ctx.db.insert("payouts", {
          ...fields,
          postId: newerPaidPostId,
          transferredAt: START + index + 1,
          sourceKey: `newer-payment:${index}`,
        });
    });

    for (const direction of ["asc", "desc"] as const) {
      const result = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
        campaignId,
        sort: "spent",
        direction,
        paginationOpts: { cursor: null, numItems: 10 },
      });
      expect(result.isPartial).toBe(true);
      expect(result.page[0]).toMatchObject({ id: unpaidPostId, spentAmount: 0 });
      for (const id of [postId, newerPaidPostId])
        expect(result.page.find((row) => row.id === id)).toMatchObject({
          spentAmount: null,
          baseAmount: null,
          cpmAmount: null,
        });
    }
    // The separate post lookup can still establish the omitted post's actual total.
    expect(
      await fixture.asCompany.query(api.campaignAnalytics.getPost, {
        campaignId,
        postId,
        from: START,
        to: START + DAY,
      }),
    ).toMatchObject({ spentAmount: 10_000, isPartial: false });
  });
});

describe("campaign Analytics observations", () => {
  test("plots cumulative daily totals and carries each known counter through unobserved days", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await snapshot(t, postId, START - 1, { views: 100, likes: 10 });
    await snapshot(t, postId, START + DAY - 1, { views: 120, likes: 13 });
    await snapshot(t, postId, START + 3 * DAY - 1, { views: 160 });
    await snapshot(t, postId, START + 4 * DAY - 1, { views: 165, likes: 20 });
    const result = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
      campaignId,
      from: START,
      to: START + 5 * DAY,
    });
    expect(result.points.map((point) => point.metrics.views)).toEqual([120, 120, 160, 165, 165]);
    expect(result.points.map((point) => point.metrics.likes)).toEqual([13, 13, 13, 20, 20]);
    expect(result.points.every((point) => point.metrics.comments === null)).toBe(true);
  });

  test("post history keeps actual baseline timestamps and breaks gaps without carrying absent counters", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await snapshot(t, postId, START - DAY, { views: 100, likes: 10 });
    await snapshot(t, postId, START + 2 * DAY, { views: 150 });
    await snapshot(t, postId, START + 3 * DAY, { views: 170, likes: 15 });
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + 4 * DAY,
    });
    expect(detail.history[0]).toMatchObject({
      at: START - DAY,
      metrics: { views: 100, likes: 10 },
    });
    expect(detail.history.find((point) => point.at === START + 2 * DAY)?.metrics.likes).toBeNull();
    expect(
      detail.history.some(
        (point) =>
          point.at > START - DAY && point.at < START + 2 * DAY && point.metrics.views === null,
      ),
    ).toBe(true);
  });
  test("aggregates recorded totals across posts without inventing counters before the first observation", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await snapshot(t, postId, START - 1, { views: 100, likes: 10 });
    await snapshot(t, postId, START + 2 * DAY, { views: 150 });
    const secondPostId = await seedPost(t, fixture.assignmentId);
    await t.run((ctx) =>
      ctx.db.patch("posts", secondPostId, {
        postedAt: START + DAY + 1,
        firstVerifiedAt: START + DAY + 1,
        // Current counters must not be backfilled into unknown historical days.
        views: 1_000,
        likes: 100,
      }),
    );
    await snapshot(t, secondPostId, START + 2 * DAY + 1, { views: 25 });
    await snapshot(t, secondPostId, START + 4 * DAY, { views: 50, likes: 2 });
    const result = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
      campaignId,
      from: START,
      to: START + 5 * DAY,
    });
    expect(result.points.map((point) => point.metrics.views)).toEqual([100, null, 175, 175, 200]);
    expect(result.points.map((point) => point.metrics.likes)).toEqual([10, null, null, null, 12]);
    expect(result.points.every((point) => point.metrics.comments === null)).toBe(true);
  });

  test("retains frozen post totals on every later day after collection ends", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { firstVerifiedAt: START - 40 * DAY, views: 100 });
      await ctx.db.patch("campaigns", campaignId, {
        endsAt: START - DAY,
        status: "closed",
        closedAt: START - DAY,
      });
    });
    await snapshot(t, postId, START - 8 * DAY, { views: 100 });
    const history = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
      campaignId,
      from: START,
      to: START + 2 * DAY,
    });
    expect(history.points.map((point) => point.metrics.views)).toEqual([100, 100]);
    expect(history.points[0].metrics.likes).toBeNull();
    expect(
      (await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId })).metrics.views,
    ).toBe(100);
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + DAY,
    });
    expect(detail.trackingEndsAt).toBe(START - 8 * DAY);
    // The client compares this persisted deadline with its current clock.
    expect(detail.trackingStopped).toBe(false);
  });

  test("post windows retain post-close history and exclude later readings, including pre-range baselines", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, {
        status: "closed",
        closedAt: START + DAY,
        endsAt: START + 10 * DAY,
      });
      await ctx.db.patch("posts", postId, { firstVerifiedAt: START - 30 * DAY });
      for (const [observedAt, views] of [
        [START - 1, 100],
        [START + DAY - 1, 120],
        [START + 2 * DAY, 150],
        [START + 2 * DAY + 1, 999],
      ])
        await ctx.db.insert("postViewSnapshots", {
          postId,
          observedAt,
          views,
          sourceKey: `financial:${observedAt}`,
          receivedAt: observedAt,
        });
    });
    await snapshot(t, postId, START - 1, { views: 100, likes: 10 });
    await snapshot(t, postId, START + 2 * DAY, { views: 150, likes: 15 });
    await snapshot(t, postId, START + 2 * DAY + 1, { views: 999, likes: 99 });
    const initial = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
      campaignId,
      from: START,
      to: START + 4 * DAY,
    });
    expect(initial.points.map((point) => point.metrics.views)).toEqual([120, 120, 150, 150]);
    expect(initial.points.map((point) => point.metrics.likes)).toEqual([10, 10, 15, 15]);
    const later = { campaignId, from: START + 3 * DAY, to: START + 5 * DAY };
    const history = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, later);
    expect(history.points.map((point) => point.metrics.views)).toEqual([150, 150]);
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      ...later,
      postId,
    });
    expect(detail.history.every((point) => point.at <= START + 2 * DAY)).toBe(true);
    expect(detail.history.at(-1)?.metrics.views).toBe(150);
  });

  test("unknown verification timing retains analytics readings without inventing a financial history window", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "closed", endsAt: undefined });
      await ctx.db.patch("posts", postId, { firstVerifiedAt: undefined });
      await ctx.db.insert("postViewSnapshots", {
        postId,
        observedAt: START,
        views: 999,
        sourceKey: "after-unknown-close",
        receivedAt: START,
      });
    });
    await snapshot(t, postId, START - 1, { views: 100, likes: 10 });
    const range = { campaignId, from: START, to: START + DAY };
    const history = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, range);
    expect(history.points[0].metrics.views).toBe(100);
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      ...range,
      postId,
    });
    expect(detail).toMatchObject({ trackingEndsAt: null, trackingStopped: true });
    expect(detail.history.map((point) => point.metrics.views)).toEqual([100]);
  });

  test("open-ended and paused campaigns retain the expired post deadline", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run((ctx) => ctx.db.patch("posts", postId, { firstVerifiedAt: START - 60 * DAY }));
    const args = { campaignId, postId, from: START, to: START + DAY };
    expect(await fixture.asCompany.query(api.campaignAnalytics.getPost, args)).toMatchObject({
      trackingEndsAt: START - 28 * DAY,
      trackingStopped: false,
    });
    await t.run((ctx) => ctx.db.patch("campaigns", campaignId, { status: "paused" }));
    expect(await fixture.asCompany.query(api.campaignAnalytics.getPost, args)).toMatchObject({
      trackingEndsAt: START - 28 * DAY,
      trackingStopped: false,
    });
  });

  test("uses legacy view snapshots without backfilling today's engagement totals", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { views: 100_000, likes: 1_000 });
      for (const [observedAt, views] of [
        [START - 1, 100],
        [START + DAY - 1, 125],
      ])
        await ctx.db.insert("postViewSnapshots", {
          postId,
          observedAt,
          receivedAt: observedAt,
          sourceKey: `legacy:${observedAt}`,
          views,
        });
    });
    const result = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
      campaignId,
      from: START,
      to: START + DAY,
    });
    expect(result.points[0].metrics).toEqual({
      views: 125,
      likes: null,
      comments: null,
      reposts: null,
      quotes: null,
    });
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + DAY,
    });
    expect(detail.history.map((point) => point.metrics.views)).toEqual([100, 125]);
    expect(detail.history.every((point) => point.metrics.likes === null)).toBe(true);
  });

  test("keeps regressing view totals unknown until recovery without changing stored provider evidence", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await snapshot(t, postId, START - 1, { views: 100 });
    await snapshot(t, postId, START + DAY - 1, { views: 90 });
    await snapshot(t, postId, START + 2 * DAY - 1, { views: 95 });
    await snapshot(t, postId, START + 4 * DAY - 1, { views: 100 });
    await snapshot(t, postId, START + 5 * DAY - 1, { views: 110 });
    const range = { campaignId, from: START, to: START + 6 * DAY };
    const history = await fixture.asCompany.query(api.campaignAnalytics.performanceHistory, range);
    expect(history.points.map((point) => point.metrics.views)).toEqual([
      null,
      null,
      null,
      100,
      110,
      110,
    ]);
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      ...range,
      postId,
    });
    expect(detail.history.map((point) => point.metrics.views)).toEqual([
      100,
      null,
      null,
      null,
      100,
      110,
    ]);
    const raw = await t.run((ctx) =>
      ctx.db
        .query("postMetricSnapshots")
        .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", postId))
        .collect(),
    );
    expect(raw.map((row) => row.views)).toEqual([100, 90, 95, 100, 110]);
  });
});

describe("campaign Analytics scope and pagination", () => {
  test("all five endpoints reject a foreign campaign and creator callers", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const foreign = await seedCampaign(t, { subject: "foreign-company", orgId: "foreign-org" });
    const requests = [
      () => foreign.asCompany.query(api.campaignAnalytics.overview, { campaignId }),
      () =>
        foreign.asCompany.query(api.campaignAnalytics.spendHistory, {
          campaignId,
          from: START,
          to: START + DAY,
        }),
      () =>
        foreign.asCompany.query(api.campaignAnalytics.performanceHistory, {
          campaignId,
          from: START,
          to: START + DAY,
        }),
      () =>
        foreign.asCompany.query(api.campaignAnalytics.listPosts, {
          campaignId,
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      () =>
        foreign.asCompany.query(api.campaignAnalytics.getPost, {
          campaignId,
          postId,
          from: START,
          to: START + DAY,
        }),
    ];
    for (const request of requests) await expectApiError(request, "not_found");
    await expectApiError(
      () => fixture.asCreator.query(api.campaignAnalytics.overview, { campaignId }),
      "forbidden",
    );
    await expectApiError(
      () =>
        fixture.asCreator.query(api.campaignAnalytics.spendHistory, {
          campaignId,
          from: START,
          to: START + DAY,
        }),
      "forbidden",
    );
    await expectApiError(
      () =>
        fixture.asCreator.query(api.campaignAnalytics.performanceHistory, {
          campaignId,
          from: START,
          to: START + DAY,
        }),
      "forbidden",
    );
    await expectApiError(
      () =>
        fixture.asCreator.query(api.campaignAnalytics.listPosts, {
          campaignId,
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      "forbidden",
    );
    await expectApiError(
      () =>
        fixture.asCreator.query(api.campaignAnalytics.getPost, {
          campaignId,
          postId,
          from: START,
          to: START + DAY,
        }),
      "forbidden",
    );
    await expectApiError(
      () => t.query(api.campaignAnalytics.overview, { campaignId }),
      "not_authenticated",
    );
  });

  test("never returns a foreign post or private joined content through a mismatched parent", async () => {
    const { t, fixture, postId, assignment, campaignId } = await setup();
    const foreign = await seedCampaign(t, { subject: "foreign-company", orgId: "foreign-org" });
    const foreignPostId = await seedPost(t, assignment._id);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", foreignPostId, { campaignId: foreign.campaignId });
      const post = (await ctx.db.get("posts", postId))!;
      await ctx.db.patch("submissions", post.submissionId, { caption: "Private foreign caption" });
      await ctx.db.patch("assignments", assignment._id, {
        companyId: foreign.membership.companyId,
        campaignId: foreign.campaignId,
      });
    });
    await expectApiError(
      () =>
        fixture.asCompany.query(api.campaignAnalytics.getPost, {
          campaignId,
          postId: foreignPostId,
          from: START,
          to: START + DAY,
        }),
      "not_found",
    );
    const detail = await fixture.asCompany.query(api.campaignAnalytics.getPost, {
      campaignId,
      postId,
      from: START,
      to: START + DAY,
    });
    expect(detail).toMatchObject({
      caption: null,
      mediaId: null,
      assignmentId: null,
      canViewAssignment: false,
      canOpenDispute: false,
      creator: { id: null },
    });
  });

  test("sorts and searches the full bounded dataset before pagination and binds cursors to filters", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const second = await seedPost(t, fixture.assignmentId);
    const third = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { views: 100 });
      await ctx.db.patch("posts", second, { views: 300 });
      await ctx.db.patch("posts", third, { views: 200 });
      await ctx.db.patch("deliverables", fixture.deliverableId, { title: "Driftwood walkthrough" });
    });
    const args = {
      campaignId,
      search: "  driftwood ",
      sort: "views" as const,
      direction: "desc" as const,
    };
    const first = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
      ...args,
      paginationOpts: { cursor: null, numItems: 1 },
    });
    expect(first).toMatchObject({ totalCount: 3, isDone: false, isPartial: false });
    expect(first.page[0].id).toBe(second);
    const next = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
      ...args,
      paginationOpts: { cursor: first.continueCursor, numItems: 2 },
    });
    expect(next.page.map((row) => row.id)).toEqual([third, postId]);
    expect(next.isDone).toBe(true);
    await expectApiError(
      () =>
        fixture.asCompany.query(api.campaignAnalytics.listPosts, {
          ...args,
          search: "other",
          paginationOpts: { cursor: first.continueCursor, numItems: 1 },
        }),
      "invalid_state",
      "analytics_cursor_invalid",
    );
    expect(
      (await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId })).metrics.views,
    ).toBe(600);
  });

  test("the posts table carries each post's video, and withholds an unreachable one", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const listArgs = { campaignId, paginationOpts: { cursor: null, numItems: 10 } };
    const rowOf = async () =>
      (await fixture.asCompany.query(api.campaignAnalytics.listPosts, listArgs)).page.find(
        (row) => row.id === postId,
      );
    expect((await rowOf())?.mediaId).not.toBeNull();

    // The submission is what authorizes the read, so a post without one names
    // no media rather than pointing a reader at a file it cannot open.
    await t.run(async (ctx) => {
      const post = (await ctx.db.get("posts", postId))!;
      await ctx.db.delete("submissions", post.submissionId);
    });
    expect((await rowOf())?.mediaId).toBeNull();
  });

  test("shows complete saved detail but only admins may open a dispute", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const args = { campaignId, postId, from: START, to: START + DAY };
    const member = await fixture.asCompany.query(api.campaignAnalytics.getPost, args);
    expect(member).toMatchObject({
      assignmentId: fixture.assignmentId,
      deliverableId: fixture.deliverableId,
      canViewAssignment: true,
      canOpenDispute: false,
    });
    expect(member.mediaId).not.toBeNull();
    await t.run((ctx) => ctx.db.patch("companyUsers", fixture.membership._id, { role: "admin" }));
    expect(
      (await fixture.asCompany.query(api.campaignAnalytics.getPost, args)).canOpenDispute,
    ).toBe(true);
    await t.run((ctx) => ctx.db.patch("posts", postId, { isActive: false }));
    await expectApiError(
      () => fixture.asCompany.query(api.campaignAnalytics.getPost, args),
      "not_found",
    );
  });

  test("does not skip or repeat remaining posts when a previous page is removed or its sort values change", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    const second = await seedPost(t, fixture.assignmentId);
    const third = await seedPost(t, fixture.assignmentId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { views: 300 });
      await ctx.db.patch("posts", second, { views: 200 });
      await ctx.db.patch("posts", third, { views: 100 });
    });
    const first = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
      campaignId,
      paginationOpts: { cursor: null, numItems: 1 },
    });
    expect(first.page[0].id).toBe(postId);
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", postId, { isActive: false });
      await ctx.db.patch("posts", third, { views: 400 });
    });
    const next = await fixture.asCompany.query(api.campaignAnalytics.listPosts, {
      campaignId,
      paginationOpts: { cursor: first.continueCursor, numItems: 10 },
    });
    expect(next.page.map((row) => row.id)).toEqual([second, third]);
    expect(next.isDone).toBe(true);
  });

  test("only verified rows consume the current-post bound and larger results declare partial", async () => {
    const { t, fixture, postId, campaignId } = await setup();
    await seedPayout(t, fixture.assignmentId, {
      postId,
      amount: 2_345,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      const post = (await ctx.db.get("posts", postId))!;
      for (let index = 0; index < 201; index++)
        await ctx.db.insert("posts", {
          submissionId: post.submissionId,
          campaignId,
          url: post.url,
          xPostId: `unverified-${index}`,
          isActive: true,
          isVerified: false,
        });
    });
    const before = await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId });
    expect(before).toMatchObject({ postCount: 1, isPartial: false });
    await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("posts")
        .withIndex("by_campaignId_and_isActive_and_isVerified", (q) =>
          q.eq("campaignId", campaignId).eq("isActive", true).eq("isVerified", false),
        )
        .take(201);
      for (const post of rows) await ctx.db.patch("posts", post._id, { isVerified: true });
    });
    expect(
      await fixture.asCompany.query(api.campaignAnalytics.overview, { campaignId }),
    ).toMatchObject({ postCount: 200, spentAmount: 2_345, isPartial: true });
  });

  test("rejects reversed, oversized, or non-UTC ranges", async () => {
    const { fixture, campaignId } = await setup();
    for (const [from, to] of [
      [START, START],
      [START, START + 85 * DAY],
      [START + 1, START + DAY],
    ]) {
      await expectApiError(
        () =>
          fixture.asCompany.query(api.campaignAnalytics.performanceHistory, {
            campaignId,
            from,
            to,
          }),
        "invalid_state",
        "analytics_range_invalid",
      );
    }
  });
});
