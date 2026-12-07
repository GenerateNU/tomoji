/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import { getDueEarningsSchedules } from "../models/earningsSchedules";
import { claimDuePayouts } from "../models/payments";
import { listEarningPosts } from "../models/posts";
import schema from "../schema";
import { expectApiError, opportunityArgs, seedUser } from "./helpers";

const modules = import.meta.glob("../**/*.ts");
const DAY = 86_400_000;
const args = { companyAdminEmail: "analytics_owner@example.com" };
const run = makeFunctionReference<
  "mutation",
  typeof args,
  { created: boolean; campaignId: Id<"campaigns">; companyId: Id<"companies"> }
>("seedAnalytics:run");
const clear = makeFunctionReference<
  "mutation",
  typeof args & { campaignId: Id<"campaigns"> },
  { deleted: boolean }
>("seedAnalytics:clear");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function setup() {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 5));
  vi.stubEnv("TOMOJI_DEV_SEED", "true");
  const t = convexTest(schema, modules);
  const owner = await seedUser(t, {
    subject: "analytics_owner",
    org: { id: "org_analytics_owner", role: "admin" },
  });
  return { t, owner };
}

test("seeds real Analytics queries with history and reconciled paid totals, keeping providers idle", async () => {
  const { t, owner } = await setup();
  const seeded = await t.mutation(run, args);
  const overview = await owner.query(api.campaignAnalytics.overview, {
    campaignId: seeded.campaignId,
  });
  expect(overview).toMatchObject({
    postCount: 3,
    creatorCount: 3,
    paidPostCount: 4,
    spentAmount: 175_840,
    baseAmount: 40_000,
    cpmAmount: 135_840,
    metrics: { views: 659_200 },
    isPartial: false,
  });
  expect(overview.opportunities).toHaveLength(3);
  expect(overview.opportunities.some((row) => row.postCount === 0 && row.spentAmount === 0)).toBe(
    true,
  );
  const today = Math.floor(Date.now() / DAY) * DAY;
  const range = { campaignId: seeded.campaignId, from: today - 41 * DAY, to: today + DAY };
  const spend = await owner.query(api.campaignAnalytics.spendHistory, range);
  const knownSpend = spend.points.flatMap((row) =>
    row.spentAmount === null ? [] : [row.spentAmount],
  );
  expect(knownSpend).toHaveLength(spend.points.length);
  expect(knownSpend.filter((amount) => amount > 0).length).toBeGreaterThanOrEqual(5);
  expect(knownSpend.reduce((sum, amount) => sum + amount, 0)).toBe(175_840);
  const performance = await owner.query(api.campaignAnalytics.performanceHistory, range);
  expect(performance.isPartial).toBe(false);
  expect(performance.points).toHaveLength(42);
  // Recorded totals carry forward once known; frozen posts retain their final counters.
  expect(
    performance.points.filter((row) => Object.values(row.metrics).every((value) => value !== null))
      .length,
  ).toBeGreaterThan(35);
  expect(performance.points.some((row) => (row.metrics.likes ?? 0) > 0)).toBe(true);
  expect(performance.points.at(-1)?.metrics).toEqual(overview.metrics);
  const knownViews = performance.points.flatMap((point) =>
    point.metrics.views === null ? [] : [point.metrics.views],
  );
  expect(knownViews).toEqual([...knownViews].sort((a, b) => a - b));
  const posts = await owner.query(api.campaignAnalytics.listPosts, {
    campaignId: seeded.campaignId,
    paginationOpts: { numItems: 20, cursor: null },
  });
  expect(posts.page).toHaveLength(3);
  const detail = await owner.query(api.campaignAnalytics.getPost, {
    ...range,
    postId: posts.page[0].id,
  });
  expect(detail.history.length).toBeGreaterThan(20);
  expect(detail.fixedFeeAmount).toBe(10_000);
  expect(detail.canViewAssignment).toBe(true);
  expect(detail.canOpenDispute).toBe(true);
  expect(detail.mediaId).toBeNull();
  expect(detail.url).toContain("tomoji-seed.example");
  await owner.query(api.assignments.get, { assignmentId: detail.assignmentId! });
  await t.mutation(internal.payouts.autoApprove, {});
  const idle = await t.run(async (ctx) => ({
    scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
    duePayments: await claimDuePayouts(ctx, 100),
    earnings: await getDueEarningsSchedules(ctx),
    pending: await ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_approvalStatus_and_reviewRequestedAt", (q) =>
        q.eq("campaignId", seeded.campaignId).eq("approvalStatus", "pending"),
      )
      .collect(),
    x: await ctx.db.query("xAccounts").collect(),
    stripe: await ctx.db.query("stripeAccounts").collect(),
  }));
  expect(idle.scheduled).toEqual([]);
  expect(idle.duePayments).toEqual([]);
  expect(idle.earnings.page).toEqual([]);
  const collection = await t.run((ctx) =>
    listEarningPosts(ctx, Date.now(), { numItems: 100, cursor: null }),
  );
  expect(collection.page).toEqual([]);
  expect(idle.pending).toHaveLength(2);
  expect(idle.x).toEqual([]);
  expect(idle.stripe).toEqual([]);
});

test("keeps the ended demo out of scheduled X collection without releasing dispute holds", async () => {
  vi.stubEnv("X_METRICS_SYNC_ENABLED", "true");
  vi.stubEnv("X_BEARER_TOKEN", "synthetic-test-token");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { t, owner } = await setup();
  const seeded = await t.mutation(run, args);
  const before = await owner.query(api.campaignAnalytics.overview, {
    campaignId: seeded.campaignId,
  });
  await t.action(internal.xMetrics.sync, { now: Date.now(), pageSize: 100 });
  expect(fetch).not.toHaveBeenCalled();
  expect(
    await owner.query(api.campaignAnalytics.overview, { campaignId: seeded.campaignId }),
  ).toEqual(before);
  const state = await t.run(async (ctx) => ({
    scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
    disputes: await ctx.db
      .query("disputes")
      .withIndex("by_companyId_and_status_and_resolvedAt", (q) =>
        q.eq("companyId", seeded.companyId).eq("status", "open"),
      )
      .collect(),
  }));
  expect(state.scheduled).toEqual([]);
  expect(state.disputes).toHaveLength(2);
  expect(state.disputes.every((dispute) => dispute.status === "open")).toBe(true);
});

async function copiedMarkerCampaign() {
  const { t, owner } = await setup();
  const campaignId = await owner.mutation(api.campaigns.create, {
    title: "Authored campaign",
    description: "Synthetic Analytics dataset v1. No real X posts, media, or payments.",
    status: "draft",
    budgetCents: 10_000,
  });
  const opportunityId = await owner.mutation(
    api.opportunities.create,
    opportunityArgs(campaignId, { status: "draft" }),
  );
  const deliverables = await owner.query(api.deliverables.list, { opportunityId });
  expect(deliverables).toHaveLength(1);
  return { t, owner, campaignId, opportunityId, deliverableId: deliverables[0]._id };
}

test("cleanup preserves authored campaigns and children with a copied demo description", async () => {
  const { t, campaignId, opportunityId, deliverableId } = await copiedMarkerCampaign();
  await expectApiError(
    () => t.mutation(clear, { ...args, campaignId }),
    "invalid_state",
    "not_analytics_demo",
  );
  const rows = await t.run(async (ctx) => [
    await ctx.db.get("campaigns", campaignId),
    await ctx.db.get("opportunities", opportunityId),
    await ctx.db.get("deliverables", deliverableId),
  ]);
  expect(rows.every((row) => row !== null)).toBe(true);
});

test("seeding never adopts an authored campaign with a copied demo description", async () => {
  const { t, campaignId } = await copiedMarkerCampaign();
  const seeded = await t.mutation(run, args);
  expect(seeded.created).toBe(true);
  expect(seeded.campaignId).not.toBe(campaignId);
  expect(await t.mutation(run, args)).toMatchObject({ ...seeded, created: false });
});

test("legacy demos without a registry entry are neither adopted nor deleted", async () => {
  const { t } = await setup();
  const seeded = await t.mutation(run, args);
  await t.run(async (ctx) => {
    const seed = (await ctx.db
      .query("analyticsDemoSeeds")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", seeded.campaignId))
      .unique())!;
    await ctx.db.delete("analyticsDemoSeeds", seed._id);
  });
  await expectApiError(() => t.mutation(run, args), "conflict", "analytics_demo_title_in_use");
  await expectApiError(
    () => t.mutation(clear, { ...args, campaignId: seeded.campaignId }),
    "invalid_state",
    "not_analytics_demo",
  );
  expect(await t.run((ctx) => ctx.db.get("campaigns", seeded.campaignId))).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.query("postMetricSnapshots").collect())).toHaveLength(107);
});

test("reruns preserve the dataset and cleanup removes only the selected demo", async () => {
  const { t, owner } = await setup();
  const before = await t.run(async (ctx) => {
    const admin = (await ctx.db.query("companyUsers").first())!;
    const campaignId = await ctx.db.insert("campaigns", {
      companyId: admin.companyId,
      createdBy: admin._id,
      title: "Real campaign",
      description: "Preserve me",
      status: "draft",
      budgetCents: 10_000,
      startsAt: Date.now(),
    });
    return campaignId;
  });
  const tableNames = Object.keys(schema.tables) as TableNames[];
  const counts = () =>
    t.run(async (ctx) =>
      Promise.all(tableNames.map(async (table) => (await ctx.db.query(table).collect()).length)),
    );
  const originalCounts = await counts();
  const first = await t.mutation(run, args);
  const seededCounts = await counts();
  expect(await t.mutation(run, args)).toMatchObject({ ...first, created: false });
  expect(await counts()).toEqual(seededCounts);
  await expectApiError(
    () => t.mutation(clear, { ...args, campaignId: before }),
    "invalid_state",
    "not_analytics_demo",
  );
  const outsider = await seedUser(t, {
    subject: "analytics_outsider",
    org: { id: "org_analytics_outsider", role: "admin" },
  });
  await expectApiError(
    () => outsider.query(api.campaignAnalytics.overview, { campaignId: first.campaignId }),
    "not_found",
  );
  await expectApiError(
    () =>
      t.mutation(clear, {
        companyAdminEmail: "analytics_outsider@example.com",
        campaignId: first.campaignId,
      }),
    "not_found",
  );
  const beforeClear = await counts();
  expect(await t.mutation(clear, { ...args, campaignId: first.campaignId })).toEqual({
    deleted: true,
  });
  const afterClear = await counts();
  expect(afterClear).toEqual(
    originalCounts.map((count, index) => count + beforeClear[index] - seededCounts[index]),
  );
  expect(await t.run((ctx) => ctx.db.get("campaigns", before))).not.toBeNull();
  await owner.query(api.campaigns.get, { campaignId: before });
  expect(await t.mutation(clear, { ...args, campaignId: first.campaignId })).toEqual({
    deleted: false,
  });
});

test("requires the dev opt-in and an existing active company admin", async () => {
  const { t } = await setup();
  vi.stubEnv("TOMOJI_DEV_SEED", "false");
  await expectApiError(() => t.mutation(run, args), "invalid_state", "dev_seed_disabled");
  expect(await t.run((ctx) => ctx.db.query("campaigns").first())).toBeNull();
  vi.stubEnv("TOMOJI_DEV_SEED", "true");
  await expectApiError(
    () => t.mutation(run, { companyAdminEmail: "missing@example.com" }),
    "invalid_state",
    "seed_company_admin_required",
  );
});

test("cleanup refuses payment attempts and rolls back without deleting demo records", async () => {
  const { t } = await setup();
  const seeded = await t.mutation(run, args);
  const paymentId = await t.run(async (ctx) => {
    const payout = (await ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_reviewRequestedAt", (q) =>
        q.eq("campaignId", seeded.campaignId),
      )
      .first())!;
    return await ctx.db.insert("payments", {
      payoutId: payout._id,
      attempt: 1,
      stripeAccountId: "acct_test_only",
      status: "failed",
    });
  });
  await expectApiError(
    () => t.mutation(clear, { ...args, campaignId: seeded.campaignId }),
    "invalid_state",
    "analytics_demo_changed",
  );
  expect(await t.run((ctx) => ctx.db.get("campaigns", seeded.campaignId))).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.get("payments", paymentId))).not.toBeNull();
  expect(await t.run((ctx) => ctx.db.query("postMetricSnapshots").collect())).toHaveLength(107);
});
