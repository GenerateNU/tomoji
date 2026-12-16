/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../_generated/api";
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
const START = Date.UTC(2026, 10, 2);

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const fixture = await seedAssignmentFixture(t);
  const first = await seedPost(t, fixture.assignmentId);
  const campaignId = await t.run(async (ctx) => {
    const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
    await ctx.db.patch("campaigns", assignment.campaignId, {
      title: "Alpha",
      budgetCents: 100_000,
    });
    await ctx.db.patch("posts", first, {
      postedAt: START - DAY,
      firstVerifiedAt: START - DAY,
      views: 100,
      likes: 10,
      comments: 2,
      reposts: 3,
      quotes: 1,
      viewsUpdatedAt: START,
    });
    return assignment.campaignId;
  });
  const second = await t.run(async (ctx) => {
    const campaign = (await ctx.db.get("campaigns", campaignId))!;
    const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
    const opportunity = (await ctx.db.get("opportunities", assignment.opportunityId))!;
    const deliverable = (await ctx.db.get("deliverables", fixture.deliverableId))!;
    const { _id: _c, _creationTime: _ct, ...campaignFields } = campaign;
    const id = await ctx.db.insert("campaigns", {
      ...campaignFields,
      title: "Beta",
      budgetCents: 200_000,
    });
    const { _id: _o, _creationTime: _ot, ...opportunityFields } = opportunity;
    const opportunityId = await ctx.db.insert("opportunities", {
      ...opportunityFields,
      campaignId: id,
    });
    const { _id: _d, _creationTime: _dt, ...deliverableFields } = deliverable;
    await ctx.db.insert("deliverables", {
      ...deliverableFields,
      opportunityId,
      title: "Beta walkthrough",
    });
    const { _id: _a, _creationTime: _at, ...assignmentFields } = assignment;
    const assignmentId = await ctx.db.insert("assignments", {
      ...assignmentFields,
      campaignId: id,
      opportunityId,
    });
    return { campaignId: id, assignmentId };
  });
  const secondPost = await seedPost(t, second.assignmentId);
  await t.run((ctx) =>
    ctx.db.patch("posts", secondPost, {
      postedAt: START + DAY,
      firstVerifiedAt: START + DAY,
      views: 300,
      likes: 30,
      comments: 5,
      reposts: 4,
      quotes: 2,
      viewsUpdatedAt: START + 2 * DAY,
    }),
  );
  return { t, fixture, campaignId, first, second: { ...second, postId: secondPost } };
}

async function snapshot(
  t: TestConvex,
  postId: Awaited<ReturnType<typeof seedPost>>,
  at: number,
  views: number,
) {
  await t.run((ctx) =>
    ctx.db.insert("postMetricSnapshots", {
      postId,
      observedAt: at,
      receivedAt: at,
      sourceKey: String(at),
      views,
    }),
  );
}

describe("company analytics", () => {
  test("aggregates across owned campaigns, filters post publication separately from transfer time, and preserves campaign options", async () => {
    const { t, fixture, campaignId, first, second } = await setup();
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 1200,
      paymentStatus: "transferred",
      transferredAt: START + DAY,
    });
    await seedPayout(t, second.assignmentId, {
      postId: second.postId,
      amount: 800,
      paymentStatus: "transferred",
      transferredAt: START - DAY,
    });
    const all = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(all).toMatchObject({
      budgetAmount: 300_000,
      spentAmount: 2000,
      baseAmount: null,
      cpmAmount: null,
      postCount: 2,
      creatorCount: 1,
      metrics: { views: 400 },
      updatedAt: START,
      isPartial: false,
    });
    expect(all.campaigns.map((row) => row.title)).toEqual(["Alpha", "Beta"]);
    const period = await fixture.asCompany.query(api.companyAnalytics.overview, {
      from: START,
      to: START + 3 * DAY,
    });
    expect(period).toMatchObject({ spentAmount: 1200, postCount: 1, metrics: { views: 300 } });
    const selected = await fixture.asCompany.query(api.companyAnalytics.overview, {
      campaignId: second.campaignId,
    });
    expect(selected).toMatchObject({ budgetAmount: 200_000, spentAmount: 800, postCount: 1 });
    expect(selected.campaignOptions.map((row) => row.id)).toEqual([campaignId, second.campaignId]);
    await t.run((ctx) => ctx.db.patch("campaigns", second.campaignId, { status: "draft" }));
    expect(
      (await fixture.asCompany.query(api.companyAnalytics.overview, {})).campaignOptions,
    ).toHaveLength(1);
  });

  test("requires company membership and refuses foreign campaign scope for every endpoint", async () => {
    const { t, fixture, campaignId } = await setup();
    const foreign = await seedCampaign(t, { subject: "foreign-company", orgId: "foreign-org" });
    await expectApiError(() => t.query(api.companyAnalytics.overview, {}), "not_authenticated");
    await expectApiError(
      () => fixture.asCreator.query(api.companyAnalytics.overview, {}),
      "forbidden",
    );
    const range = { campaignId, from: START, to: START + DAY };
    await expectApiError(
      () => foreign.asCompany.query(api.companyAnalytics.overview, { campaignId }),
      "not_found",
    );
    await expectApiError(
      () => foreign.asCompany.query(api.companyAnalytics.spendHistory, range),
      "not_found",
    );
    await expectApiError(
      () => foreign.asCompany.query(api.companyAnalytics.performanceHistory, range),
      "not_found",
    );
    await expectApiError(
      () =>
        foreign.asCompany.query(api.companyAnalytics.listPosts, {
          campaignId,
          paginationOpts: { cursor: null, numItems: 10 },
        }),
      "not_found",
    );
    expect((await foreign.asCompany.query(api.companyAnalytics.overview, {})).metrics.views).toBe(
      0,
    );
  });

  test("sorts the company dataset before paging and binds cursors to campaign and period", async () => {
    const { fixture, second } = await setup();
    const args = { sort: "views" as const, direction: "desc" as const };
    const page = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      ...args,
      paginationOpts: { cursor: null, numItems: 1 },
    });
    expect(page).toMatchObject({ totalCount: 2, isDone: false });
    expect(page.page[0]).toMatchObject({
      id: second.postId,
      campaign: { id: second.campaignId, title: "Beta" },
    });
    const next = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      ...args,
      paginationOpts: { cursor: page.continueCursor, numItems: 10 },
    });
    expect(next).toMatchObject({ isDone: true });
    expect(next.page).toHaveLength(1);
    await expectApiError(
      () =>
        fixture.asCompany.query(api.companyAnalytics.listPosts, {
          ...args,
          from: START,
          paginationOpts: { cursor: page.continueCursor, numItems: 10 },
        }),
      "invalid_state",
      "analytics_cursor_invalid",
    );
    expect(
      (
        await fixture.asCompany.query(api.companyAnalytics.listPosts, {
          search: "beta",
          paginationOpts: { cursor: null, numItems: 10 },
        })
      ).totalCount,
    ).toBe(1);
  });

  test("uses a shared history window and retains post-close observations only through the original 32-day deadline", async () => {
    const { t, fixture, campaignId, first, second } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("campaigns", campaignId, { status: "closed", closedAt: START });
      await ctx.db.patch("posts", first, { firstVerifiedAt: START - 30 * DAY });
      await ctx.db.patch("posts", second.postId, {
        postedAt: START - DAY,
        firstVerifiedAt: START - DAY,
      });
    });
    await snapshot(t, first, START - 1, 100);
    await snapshot(t, first, START + 2 * DAY, 150);
    await snapshot(t, first, START + 2 * DAY + 1, 999);
    await snapshot(t, second.postId, START - 1, 300);
    const history = await fixture.asCompany.query(api.companyAnalytics.performanceHistory, {
      from: START,
      to: START + 4 * DAY,
    });
    expect(history.points.map((point) => point.metrics.views)).toEqual([400, 400, 450, 450]);
    expect(history.isPartial).toBe(false);
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 1234,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    expect(
      (
        await fixture.asCompany.query(api.companyAnalytics.spendHistory, {
          from: START,
          to: START + 7 * DAY,
        })
      ).points,
    ).toEqual([{ at: START, spentAmount: 1234 }]);
  });
  test("keeps paid historical posts and deleted campaigns in spend, with recorded incremental breakdowns", async () => {
    const { t, fixture, campaignId, first, second } = await setup();
    const payoutId = await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 2500,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
      const earningsId = await ctx.db.insert("deliverableEarnings", {
        assignmentId: fixture.assignmentId,
        deliverableId: fixture.deliverableId,
        postId: first,
        creatorId: fixture.creatorId,
        companyId: fixture.membership.companyId,
        campaignId,
        fixedFeeCents: 1000,
        cpmRateCents: 100,
        paymentCapCents: 10000,
        currency: "usd",
        policyVersion: 1,
        startedAt: START,
        endsAt: START + 30 * DAY,
      });
      await ctx.db.insert("earningCalculations", {
        earningsId,
        assignmentId: assignment._id,
        deliverableId: fixture.deliverableId,
        postId: first,
        periodIndex: 0,
        periodStartsAt: START,
        periodEndsAt: START + DAY,
        isFinal: false,
        component: "combined",
        sourceKey: "known-breakdown",
        status: "recorded",
        fixedFeeCents: 1000,
        cpmRateCents: 100,
        paymentCapCents: 10000,
        currency: "usd",
        policyVersion: 1,
        calculatedAt: START,
        fixedEarnedCents: 9999,
        variableEarnedCents: 9999,
        newFixedCents: 1000,
        newVariableCents: 1500,
        newPayoutCents: 2500,
        payoutId,
      });
      await ctx.db.delete("posts", first);
      await ctx.db.delete("assignments", fixture.assignmentId);
      await ctx.db.delete("campaigns", campaignId);
    });
    const result = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(result).toMatchObject({
      spentAmount: 2500,
      baseAmount: 1000,
      cpmAmount: 1500,
      postCount: 1,
      paidPostCount: 1,
      budgetAmount: 200000,
    });
    expect(result.campaigns.find((row) => row.id === null)).toMatchObject({
      title: "Unavailable campaign",
      spentAmount: 2500,
      baseAmount: 1000,
      cpmAmount: 1500,
      budgetAmount: null,
    });
    expect(result.campaignOptions.map((row) => row.id)).toEqual([second.campaignId]);
  });

  test("does not pretend missing counters or publication times are known", async () => {
    const { t, fixture, first, second } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", first, { likes: undefined, viewsUpdatedAt: undefined });
      await ctx.db.patch("posts", second.postId, { isVerified: false });
    });
    expect(await fixture.asCompany.query(api.companyAnalytics.overview, {})).toMatchObject({
      postCount: 1,
      metrics: { views: 100, likes: null },
      missingMetricPosts: 1,
      updatedAt: null,
    });
    expect(
      await fixture.asCompany.query(api.companyAnalytics.overview, {
        from: START,
        to: START + DAY,
      }),
    ).toMatchObject({ postCount: 0, metrics: { views: 0 }, isPartial: false });
    await t.run((ctx) => ctx.db.patch("posts", first, { postedAt: undefined }));
    expect(
      await fixture.asCompany.query(api.companyAnalytics.overview, {
        from: START,
        to: START + DAY,
      }),
    ).toMatchObject({ metrics: { views: null }, isPartial: true });
  });

  test("flags undated/invalid successful payments while excluding failed attempts", async () => {
    const { t, fixture, first } = await setup();
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 1200,
      paymentStatus: "needsAttention",
      transferredAt: START,
    });
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 800,
      paymentStatus: "transferred",
    });
    expect(await fixture.asCompany.query(api.companyAnalytics.overview, {})).toMatchObject({
      spentAmount: 800,
      isPartial: false,
    });
    expect(
      await fixture.asCompany.query(api.companyAnalytics.overview, {
        from: START,
        to: START + DAY,
      }),
    ).toMatchObject({ spentAmount: null, baseAmount: null, cpmAmount: null, isPartial: true });
    expect(
      await fixture.asCompany.query(api.companyAnalytics.spendHistory, {
        from: START,
        to: START + DAY,
      }),
    ).toMatchObject({ points: [{ spentAmount: null }], isPartial: true });
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 100,
      paymentStatus: "transferred",
      transferredAt: START,
      currency: "eur",
    });
    expect(await fixture.asCompany.query(api.companyAnalytics.overview, {})).toMatchObject({
      spentAmount: null,
      isPartial: true,
    });
  });

  test("applies one global post budget across campaigns and never reports truncated metrics as exact", async () => {
    const { t, fixture, first, second } = await setup();
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 4321,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      for (const postId of [first, second.postId]) {
        const { _id, _creationTime, ...fields } = (await ctx.db.get("posts", postId))!;
        for (let index = 0; index < 100; index++)
          await ctx.db.insert("posts", { ...fields, xPostId: `global-cap-${postId}-${index}` });
      }
    });
    const overview = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(overview).toMatchObject({
      postCount: 200,
      spentAmount: 4321,
      metrics: { views: null },
      updatedAt: null,
      trackingEndsAt: null,
      trackingStopped: false,
      isPartial: true,
    });
    expect(overview.campaigns.every((row) => row.metrics.views === null)).toBe(true);
    const posts = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      paginationOpts: { cursor: null, numItems: 100 },
    });
    expect(posts).toMatchObject({ totalCount: 200, isPartial: true });
    expect(posts.page).toHaveLength(100);
    const history = await fixture.asCompany.query(api.companyAnalytics.performanceHistory, {
      from: START,
      to: START + DAY,
    });
    expect(history).toMatchObject({ points: [{ metrics: { views: null } }], isPartial: true });
  });

  test("caps transfers globally and preserves zero only for provably unpaid posts", async () => {
    const { t, fixture, first, second } = await setup();
    const payoutId = await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 1,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get("payouts", payoutId))!;
      for (let index = 0; index < 1000; index++)
        await ctx.db.insert("payouts", { ...fields, sourceKey: `cap-${index}` });
    });
    const overview = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(overview).toMatchObject({
      spentAmount: null,
      baseAmount: null,
      cpmAmount: null,
      isPartial: true,
    });
    expect(overview.campaigns.every((row) => row.spentAmount === null)).toBe(true);
    const posts = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      paginationOpts: { cursor: null, numItems: 10 },
    });
    expect(posts.page.find((row) => row.id === first)?.spentAmount).toBeNull();
    expect(posts.page.find((row) => row.id === second.postId)?.spentAmount).toBe(0);
    expect(
      (
        await fixture.asCompany.query(api.companyAnalytics.spendHistory, {
          from: START,
          to: START + DAY,
        })
      ).points[0].spentAmount,
    ).toBeNull();
  });

  test("rejects invalid ranges, oversized paging and filter reuse", async () => {
    const { fixture, second } = await setup();
    for (const args of [
      { from: -1 },
      { from: START, to: START },
      { to: Number.MAX_SAFE_INTEGER + 1 },
    ])
      await expectApiError(
        () => fixture.asCompany.query(api.companyAnalytics.overview, args),
        "invalid_state",
        "analytics_range_invalid",
      );
    for (const args of [
      { from: START + 1, to: START + DAY },
      { from: START, to: START + 85 * DAY },
    ])
      await expectApiError(
        () => fixture.asCompany.query(api.companyAnalytics.performanceHistory, args),
        "invalid_state",
        "analytics_range_invalid",
      );
    await expectApiError(
      () =>
        fixture.asCompany.query(api.companyAnalytics.listPosts, {
          paginationOpts: { cursor: null, numItems: 101 },
        }),
      "invalid_state",
      "analytics_page_size_invalid",
    );
    const first = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    await expectApiError(
      () =>
        fixture.asCompany.query(api.companyAnalytics.listPosts, {
          campaignId: second.campaignId,
          paginationOpts: { cursor: first.continueCursor, numItems: 10 },
        }),
      "invalid_state",
      "analytics_cursor_invalid",
    );
  });

  test("stays within transaction limits with distinct current-post parents and deleted historical campaigns", async () => {
    const { t, fixture, first, second } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", first, { isActive: false });
      await ctx.db.patch("posts", second.postId, { isActive: false });
      const assignment = (await ctx.db.get("assignments", fixture.assignmentId))!;
      const opportunity = (await ctx.db.get("opportunities", assignment.opportunityId))!;
      const deliverable = (await ctx.db.get("deliverables", fixture.deliverableId))!;
      const post = (await ctx.db.get("posts", first))!;
      const submission = (await ctx.db.get("submissions", post.submissionId))!;
      const campaign = (await ctx.db.get("campaigns", assignment.campaignId))!;
      const { _id: _a, _creationTime: _at, ...assignmentFields } = assignment;
      const { _id: _o, _creationTime: _ot, ...opportunityFields } = opportunity;
      const { _id: _d, _creationTime: _dt, ...deliverableFields } = deliverable;
      const { _id: _s, _creationTime: _st, ...submissionFields } = submission;
      const { _id: _p, _creationTime: _pt, ...postFields } = post;
      const { _id: _c, _creationTime: _ct, ...campaignFields } = campaign;
      for (let index = 0; index < 200; index++) {
        const userId = await ctx.db.insert("users", {
          workosId: `load-${index}`,
          firstName: `Creator ${index}`,
          lastName: "",
          email: `load-${index}@example.test`,
          role: "creator",
          isActive: true,
        });
        const creatorId = await ctx.db.insert("creators", { userId });
        const opportunityId = await ctx.db.insert("opportunities", {
          ...opportunityFields,
          title: `Opportunity ${index}`,
        });
        const assignmentId = await ctx.db.insert("assignments", {
          ...assignmentFields,
          opportunityId,
          creatorId,
        });
        const deliverableId = await ctx.db.insert("deliverables", {
          ...deliverableFields,
          opportunityId,
        });
        const submissionId = await ctx.db.insert("submissions", {
          ...submissionFields,
          assignmentId,
          deliverableId,
        });
        await ctx.db.insert("posts", {
          ...postFields,
          isActive: true,
          submissionId,
          creatorId,
          xPostId: `load-${index}`,
        });
      }
      for (let index = 0; index < 1000; index++) {
        const campaignId = await ctx.db.insert("campaigns", {
          ...campaignFields,
          title: `Deleted ${index}`,
        });
        await ctx.db.insert("payouts", {
          companyId: assignment.companyId,
          campaignId,
          assignmentId: fixture.assignmentId,
          creatorId: fixture.creatorId,
          postId: first,
          sourceKey: `load-payment-${index}`,
          amount: 1,
          currency: "usd",
          approvalStatus: "approved",
          paymentStatus: "transferred",
          transferredAt: START,
          reviewRequestedAt: START,
          approvalDueAt: START,
        });
        await ctx.db.delete("campaigns", campaignId);
      }
    });
    const result = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(result).toMatchObject({
      spentAmount: 1000,
      postCount: 200,
      metrics: { views: 20000 },
      isPartial: false,
    });
    expect(result.creators).toHaveLength(200);
    expect(result.campaigns.find((row) => row.id === null)?.spentAmount).toBe(1000);
    const posts = await fixture.asCompany.query(api.companyAnalytics.listPosts, {
      paginationOpts: { cursor: null, numItems: 100 },
    });
    expect(posts).toMatchObject({ totalCount: 200, isPartial: false });
    expect(posts.page).toHaveLength(100);
  }, 15000);

  test("uses indexed transfer periods before the payment cap for company and campaign filters", async () => {
    const { t, fixture, first, campaignId } = await setup();
    await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 1234,
      paymentStatus: "transferred",
      transferredAt: START,
    });
    const old = await seedPayout(t, fixture.assignmentId, {
      postId: first,
      amount: 99,
      paymentStatus: "transferred",
      transferredAt: START - DAY,
    });
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get("payouts", old))!;
      for (let index = 0; index < 1000; index++)
        await ctx.db.insert("payouts", { ...fields, sourceKey: `older-${index}` });
    });
    for (const filter of [{}, { campaignId }]) {
      expect(
        await fixture.asCompany.query(api.companyAnalytics.overview, {
          ...filter,
          from: START,
          to: START + DAY,
        }),
      ).toMatchObject({ spentAmount: 1234, isPartial: false });
      expect(
        await fixture.asCompany.query(api.companyAnalytics.spendHistory, {
          ...filter,
          from: START,
          to: START + DAY,
        }),
      ).toMatchObject({ points: [{ spentAmount: 1234 }], isPartial: false });
    }
  });

  test("shares the 6000-observation history budget across every campaign", async () => {
    const { t, fixture, first, second } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.patch("posts", second.postId, {
        postedAt: START - DAY,
        firstVerifiedAt: START - DAY,
      });
      for (const postId of [first, second.postId])
        for (let index = 0; index < 3001; index++) {
          const at = START + index * 10;
          await ctx.db.insert("postMetricSnapshots", {
            postId,
            observedAt: at,
            receivedAt: at,
            sourceKey: `shared-${index}`,
            views: index,
          });
        }
    });
    const history = await fixture.asCompany.query(api.companyAnalytics.performanceHistory, {
      from: START,
      to: START + DAY,
    });
    expect(history).toMatchObject({ isPartial: true, points: [{ metrics: { views: null } }] });
  }, 15000);

  test("bounds the company catalog and keeps a selected campaign accessible outside the initial catalog", async () => {
    const { t, fixture, campaignId } = await setup();
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...fields } = (await ctx.db.get("campaigns", campaignId))!;
      for (let index = 0; index < 100; index++)
        await ctx.db.insert("campaigns", { ...fields, title: `Campaign ${index}` });
    });
    const all = await fixture.asCompany.query(api.companyAnalytics.overview, {});
    expect(all).toMatchObject({ budgetAmount: null, metrics: { views: null }, isPartial: true });
    expect(all.campaignOptions).toHaveLength(100);
    const selected = await fixture.asCompany.query(api.companyAnalytics.overview, { campaignId });
    expect(selected).toMatchObject({ budgetAmount: 100000, metrics: { views: 100 } });
    expect(selected.campaignOptions.some((campaign) => campaign.id === campaignId)).toBe(true);
  });
});
