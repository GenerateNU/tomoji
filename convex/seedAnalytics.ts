import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { apiError } from "./lib/errors";
import { getCampaignAnalyticsOverview } from "./models/campaignAnalytics";
import { getCompanyUserByUserId } from "./models/companyUsers";
import { getEmailOwner, normalizeEmail } from "./models/users";

const DAY = 86_400_000;
const TITLE = "[Demo] Analytics";
const MARKER = "Synthetic Analytics dataset v1. No real X posts, media, or payments.";
const LIMIT = 500;
const accountArgs = { companyAdminEmail: v.string() };
const terms = { fixedFeeCents: 10_000, cpmRateCents: 200, paymentCapCents: 500_000 };

function requireDevSeed() {
  if (env.TOMOJI_DEV_SEED !== "true")
    throw apiError("invalid_state", { reason: "dev_seed_disabled" });
}

async function requireAdmin(ctx: MutationCtx, email: string) {
  const user = await getEmailOwner(ctx, normalizeEmail(email));
  const admin = user ? await getCompanyUserByUserId(ctx, user._id) : null;
  const company = admin ? await ctx.db.get("companies", admin.companyId) : null;
  if (user?.role !== "company" || !user.isActive || admin?.role !== "admin" || !company?.isActive)
    throw apiError("invalid_state", { reason: "seed_company_admin_required" });
  return { user, admin, company };
}

function bounded<T>(rows: T[]): T[] {
  if (rows.length > LIMIT) throw apiError("invalid_state", { reason: "analytics_demo_read_limit" });
  return rows;
}

async function summary(ctx: MutationCtx, companyId: Id<"companies">, campaignId: Id<"campaigns">) {
  const overview = await getCampaignAnalyticsOverview(ctx, companyId, campaignId);
  const posts = bounded(
    await ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_isActive", (q) => q.eq("campaignId", campaignId))
      .take(LIMIT + 1),
  );
  const payouts = bounded(
    await ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_reviewRequestedAt", (q) => q.eq("campaignId", campaignId))
      .take(LIMIT + 1),
  );
  return {
    companyId,
    campaignId,
    currentPosts: overview.postCount,
    historicalPosts: posts.length - overview.postCount,
    successfulPayments: payouts.filter((row) => row.paymentStatus === "transferred").length,
    pendingPayments: payouts.filter((row) => row.approvalStatus === "pending").length,
    spentAmount: overview.spentAmount,
    baseAmount: overview.baseAmount,
    cpmAmount: overview.cpmAmount,
  };
}

async function seedCreator(ctx: MutationCtx, campaignId: Id<"campaigns">, index: number) {
  const names = [
    ["Maya", "Chen"],
    ["Noah", "Rivera"],
    ["Priya", "Raman"],
  ];
  const [firstName, lastName] = names[index];
  const userId = await ctx.db.insert("users", {
    workosId: `analytics_demo_${campaignId}_${index}`,
    email: `analytics-${campaignId}-${index}@tomoji-seed.example`,
    firstName,
    lastName,
    role: "creator",
    isActive: true,
  });
  return await ctx.db.insert("creators", { userId, countryOfResidence: "US" });
}

async function seedPost(
  ctx: MutationCtx,
  campaign: Doc<"campaigns">,
  opportunityId: Id<"opportunities">,
  creatorId: Id<"creators">,
  approvedBy: Id<"users">,
  spec: { title: string; startedAt: number; views: number; historical?: boolean },
) {
  const days = spec.historical ? 7 : 30;
  const endedAt = spec.startedAt + days * DAY;
  const lastObservationDay = spec.historical ? days : days + 2;
  const lastObservedAt = spec.startedAt + lastObservationDay * DAY;
  const scope = { campaignId: campaign._id, companyId: campaign.companyId, creatorId };
  const assignmentId = await ctx.db.insert("assignments", {
    ...scope,
    opportunityId,
    ...terms,
    usesAiReview: false,
    status: "completed",
  });
  const deliverableId = await ctx.db.insert("deliverables", {
    opportunityId,
    createdBy: campaign.createdBy,
    title: spec.title,
    description: "Demonstrate one product workflow and disclose the sponsorship with #ad.",
  });
  const submissionId = await ctx.db.insert("submissions", {
    assignmentId,
    deliverableId,
    draftDescription: "Synthetic Analytics example; no uploaded media.",
    caption: `A closer look at ${spec.title.toLowerCase()}. Built for the Analytics demo. #ad`,
    usesAiReview: false,
    status: "approved",
    reviewerType: "companyUser",
    reviewedBy: campaign.createdBy,
    reviewedAt: spec.startedAt,
  });
  const counters = (day: number) => {
    const views = Math.floor(spec.views * (Math.min(day, days) / days) ** 1.35);
    return {
      views,
      likes: Math.floor(views * 0.031),
      comments: Math.floor(views * 0.004),
      reposts: Math.floor(views * 0.006),
      quotes: Math.floor(views * 0.0012),
    };
  };
  const postId = await ctx.db.insert("posts", {
    submissionId,
    campaignId: campaign._id,
    url: `https://tomoji-seed.example/analytics/${submissionId}`,
    xPostId: `analytics-demo-${submissionId}`,
    isActive: !spec.historical,
    isVerified: true,
    captionCheck: "match",
    postedAt: spec.startedAt,
    firstVerifiedAt: spec.startedAt,
    earningsTrackingVersion: 1,
    ...(spec.historical ? { removedAt: endedAt, removalSourceKey: "analytics-demo-removed" } : {}),
    ...counters(days),
    viewsUpdatedAt: lastObservedAt,
    engagementUpdatedAt: {
      likes: lastObservedAt,
      comments: lastObservedAt,
      reposts: lastObservedAt,
      quotes: lastObservedAt,
    },
  });
  const earningsId = await ctx.db.insert("deliverableEarnings", {
    ...scope,
    assignmentId,
    deliverableId,
    postId,
    ...terms,
    currency: "usd",
    policyVersion: 1,
    startedAt: spec.startedAt,
    endsAt: spec.startedAt + 30 * DAY,
    ...(spec.historical ? { cutoffAt: endedAt, cutoffReason: "removed" as const } : {}),
  });
  // Complete schedules have no nextCheckAt, so no settlement or provider work is eligible.
  await ctx.db.insert("earningsSchedules", { earningsId, status: "complete", retryCount: 0 });
  const snapshots = new Map<number, Id<"postViewSnapshots">>();
  for (let day = 0; day <= lastObservationDay; day++) {
    const observedAt = spec.startedAt + day * DAY;
    const sourceKey = `analytics-demo-day-${day}`;
    const values = counters(day);
    await ctx.db.insert("postMetricSnapshots", {
      postId,
      observedAt,
      receivedAt: observedAt,
      sourceKey,
      ...values,
    });
    snapshots.set(
      day,
      await ctx.db.insert("postViewSnapshots", {
        postId,
        observedAt,
        receivedAt: observedAt,
        sourceKey,
        views: values.views,
      }),
    );
  }
  const boundaries = spec.historical ? [7] : [7, 14, 21, 28, 30];
  let previousVariable = 0;
  let previousDay = 0;
  for (const [periodIndex, day] of boundaries.entries()) {
    const cutoffViews = counters(day).views;
    const variable = Math.floor((cutoffViews * terms.cpmRateCents) / 1_000);
    const newFixedCents = periodIndex === 0 ? terms.fixedFeeCents : 0;
    const newVariableCents = variable - previousVariable;
    const amount = newFixedCents + newVariableCents;
    const at = spec.startedAt + day * DAY;
    const sourceKey = `analytics-demo-period-${periodIndex}`;
    const payoutId = await ctx.db.insert("payouts", {
      ...scope,
      assignmentId,
      deliverableId,
      postId,
      sourceKey,
      amount,
      currency: "usd",
      earningPeriod: { startsAt: spec.startedAt + previousDay * DAY, endsAt: at },
      reviewRequestedAt: at,
      approvalDueAt: at + 3 * DAY,
      approvalStatus: "approved",
      approvedAt: at,
      approvalSource: "company",
      approvedBy,
      paymentStatus: "transferred",
      transferredAt: at,
    });
    await ctx.db.insert("earningCalculations", {
      earningsId,
      assignmentId,
      deliverableId,
      postId,
      periodIndex,
      periodStartsAt: spec.startedAt + previousDay * DAY,
      periodEndsAt: at,
      isFinal: day === days,
      component: "combined",
      sourceKey,
      status: "recorded",
      ...terms,
      currency: "usd",
      policyVersion: 1,
      baselineSnapshotId: snapshots.get(0),
      cutoffSnapshotId: snapshots.get(day),
      baselineViews: 0,
      cutoffViews,
      cumulativeEligibleViews: cutoffViews,
      previouslyRecordedEarningsCents:
        (periodIndex === 0 ? 0 : terms.fixedFeeCents) + previousVariable,
      fixedEarnedCents: terms.fixedFeeCents,
      variableEarnedCents: variable,
      totalEarnedCents: terms.fixedFeeCents + variable,
      newFixedCents,
      newVariableCents,
      newPayoutCents: amount,
      capApplied: false,
      payoutId,
      calculatedAt: at,
      completedAt: at,
    });
    previousVariable = variable;
    previousDay = day;
  }
  return { assignmentId, deliverableId, postId, ...scope };
}

/** Inserts only synthetic stored evidence. Never calls providers or schedules jobs. */
export const run = internalMutation({
  args: accountArgs,
  returns: v.object({
    created: v.boolean(),
    campaignId: v.id("campaigns"),
    companyId: v.id("companies"),
    currentPosts: v.number(),
    historicalPosts: v.number(),
    successfulPayments: v.number(),
    pendingPayments: v.number(),
    spentAmount: v.union(v.number(), v.null()),
    baseAmount: v.union(v.number(), v.null()),
    cpmAmount: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, { companyAdminEmail }) => {
    requireDevSeed();
    const { user, admin, company } = await requireAdmin(ctx, companyAdminEmail);
    const seed = await ctx.db
      .query("analyticsDemoSeeds")
      .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
      .unique();
    if (seed) {
      const campaign = await ctx.db.get("campaigns", seed.campaignId);
      if (!campaign || campaign.companyId !== company._id)
        throw apiError("invalid_state", { reason: "analytics_demo_changed" });
      return { created: false, ...(await summary(ctx, company._id, campaign._id)) };
    }
    const campaigns = bounded(
      await ctx.db
        .query("campaigns")
        .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
        .take(LIMIT + 1),
    );
    // Never adopt unregistered campaigns, including demos made before the registry existed.
    if (campaigns.some((row) => row.title === TITLE))
      throw apiError("conflict", { reason: "analytics_demo_title_in_use" });
    const today = Math.floor(Date.now() / DAY) * DAY;
    const campaignId = await ctx.db.insert("campaigns", {
      companyId: company._id,
      createdBy: admin._id,
      title: TITLE,
      description: MARKER,
      status: "closed",
      budgetCents: 2_500_000,
      closedAt: today - DAY,
    });
    await ctx.db.insert("analyticsDemoSeeds", { companyId: company._id, campaignId });
    const campaign = (await ctx.db.get("campaigns", campaignId))!;
    const creatorIds = [];
    for (let index = 0; index < 3; index++)
      creatorIds.push(await seedCreator(ctx, campaignId, index));
    const opportunityIds = [];
    for (const [index, title] of [
      "Product walkthrough",
      "Launch-day stories",
      "Tips and tricks",
    ].entries()) {
      opportunityIds.push(
        await ctx.db.insert("opportunities", {
          companyId: company._id,
          campaignId,
          createdBy: admin._id,
          title,
          description: "Synthetic opportunity for local Analytics testing.",
          isGated: false,
          usesAiReviewDefault: false,
          maxSlots: 5,
          numFilledSlots: [1, 3, 0][index],
          deadline: today - DAY,
          status: "closed",
          ...terms,
          contentRequirements: "Show the product in use and include #ad.",
          reviewPolicy: "Company reviews the draft before publication.",
        }),
      );
    }
    const specs = [
      { title: "Debugging in five minutes", daysAgo: 44, views: 53_200, opportunity: 0 },
      { title: "Building a launch-day workflow", daysAgo: 38, views: 143_000, opportunity: 1 },
      { title: "A faster way to ship", daysAgo: 33, views: 463_000, opportunity: 1 },
    ];
    for (const [index, spec] of specs.entries()) {
      const record = await seedPost(
        ctx,
        campaign,
        opportunityIds[spec.opportunity],
        creatorIds[index],
        user._id,
        {
          ...spec,
          startedAt: today - spec.daysAgo * DAY,
        },
      );
      if (index < 2) {
        await ctx.db.insert("payouts", {
          ...record,
          sourceKey: "analytics-demo-pending",
          amount: 2_500 * (index + 1),
          currency: "usd",
          reviewRequestedAt: today - 5 * DAY,
          approvalDueAt: today - 2 * DAY,
          approvalStatus: "pending",
          paymentStatus: "notStarted",
        });
        const creator = (await ctx.db.get("creators", creatorIds[index]))!;
        // An open dispute holds these examples even after their review deadline.
        await ctx.db.insert("disputes", {
          assignmentId: record.assignmentId,
          campaignId,
          companyId: company._id,
          creatorId: creatorIds[index],
          postId: record.postId,
          openedBy: creator.userId,
          openedByRole: "creator",
          reason: "payoutAmount",
          status: "open",
          description:
            "Synthetic hold: this pending payment must stay excluded from Analytics spend.",
        });
      }
    }
    await seedPost(ctx, campaign, opportunityIds[1], creatorIds[0], user._id, {
      title: "Archived product teaser",
      startedAt: today - 46 * DAY,
      views: 20_000,
      historical: true,
    });
    return { created: true, ...(await summary(ctx, company._id, campaignId)) };
  },
});

/** Removes a registered demo and its rows; refuses real campaigns and changed provider state. */
export const clear = internalMutation({
  args: { ...accountArgs, campaignId: v.id("campaigns") },
  returns: v.object({ deleted: v.boolean() }),
  handler: async (ctx, { companyAdminEmail, campaignId }) => {
    requireDevSeed();
    const { company } = await requireAdmin(ctx, companyAdminEmail);
    const campaign = await ctx.db.get("campaigns", campaignId);
    if (!campaign) return { deleted: false };
    if (campaign.companyId !== company._id) throw apiError("not_found", { resource: "campaign" });
    const seed = await ctx.db
      .query("analyticsDemoSeeds")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", campaignId))
      .unique();
    if (!seed || seed.companyId !== company._id)
      throw apiError("invalid_state", { reason: "not_analytics_demo" });
    const assignments = bounded(
      await ctx.db
        .query("assignments")
        .withIndex("by_campaignId", (q) => q.eq("campaignId", campaignId))
        .take(LIMIT + 1),
    );
    const opportunities = bounded(
      await ctx.db
        .query("opportunities")
        .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaignId))
        .take(LIMIT + 1),
    );
    const posts = bounded(
      await ctx.db
        .query("posts")
        .withIndex("by_campaignId_and_isActive", (q) => q.eq("campaignId", campaignId))
        .take(LIMIT + 1),
    );
    const payouts = bounded(
      await ctx.db
        .query("payouts")
        .withIndex("by_campaignId_and_reviewRequestedAt", (q) => q.eq("campaignId", campaignId))
        .take(LIMIT + 1),
    );
    const creatorIds = [...new Set(assignments.map((row) => row.creatorId))];
    const creators = [];
    for (const creatorId of creatorIds) {
      const creator = await ctx.db.get("creators", creatorId);
      const user = creator ? await ctx.db.get("users", creator.userId) : null;
      const otherAssignments = bounded(
        await ctx.db
          .query("assignments")
          .withIndex("by_creatorId_and_status", (q) => q.eq("creatorId", creatorId))
          .take(LIMIT + 1),
      );
      const x = await ctx.db
        .query("xAccounts")
        .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
        .first();
      const stripe = await ctx.db
        .query("stripeAccounts")
        .withIndex("by_creatorId", (q) => q.eq("creatorId", creatorId))
        .first();
      if (
        !creator ||
        !user?.workosId.startsWith(`analytics_demo_${campaignId}_`) ||
        x ||
        stripe ||
        otherAssignments.some((row) => row.campaignId !== campaignId)
      )
        throw apiError("invalid_state", { reason: "analytics_demo_changed" });
      creators.push({ creator, user });
    }
    for (const payout of payouts) {
      const payment = await ctx.db
        .query("payments")
        .withIndex("by_payoutId_and_attempt", (q) => q.eq("payoutId", payout._id))
        .first();
      if (payment || !payout.sourceKey.startsWith("analytics-demo-"))
        throw apiError("invalid_state", { reason: "analytics_demo_changed" });
    }
    for (const post of posts) {
      for (const table of ["postMetricSnapshots", "postViewSnapshots"] as const) {
        const rows = bounded(
          await ctx.db
            .query(table)
            .withIndex("by_postId_and_observedAt", (q) => q.eq("postId", post._id))
            .take(LIMIT + 1),
        );
        for (const row of rows) await ctx.db.delete(table, row._id);
      }
      await ctx.db.delete("posts", post._id);
    }
    for (const assignment of assignments) {
      const earnings = bounded(
        await ctx.db
          .query("deliverableEarnings")
          .withIndex("by_assignmentId_and_deliverableId", (q) =>
            q.eq("assignmentId", assignment._id),
          )
          .take(LIMIT + 1),
      );
      for (const row of earnings) {
        const schedules = bounded(
          await ctx.db
            .query("earningsSchedules")
            .withIndex("by_earningsId", (q) => q.eq("earningsId", row._id))
            .take(LIMIT + 1),
        );
        if (
          schedules.some((schedule) => schedule.queuedWorker || schedule.nextCheckAt !== undefined)
        )
          throw apiError("invalid_state", { reason: "analytics_demo_changed" });
        for (const schedule of schedules) await ctx.db.delete("earningsSchedules", schedule._id);
        const calculations = bounded(
          await ctx.db
            .query("earningCalculations")
            .withIndex("by_earningsId_and_periodIndex", (q) => q.eq("earningsId", row._id))
            .take(LIMIT + 1),
        );
        for (const calculation of calculations)
          await ctx.db.delete("earningCalculations", calculation._id);
        await ctx.db.delete("deliverableEarnings", row._id);
      }
      const submissions = bounded(
        await ctx.db
          .query("submissions")
          .withIndex("by_assignmentId_and_deliverableId", (q) =>
            q.eq("assignmentId", assignment._id),
          )
          .take(LIMIT + 1),
      );
      for (const submission of submissions) await ctx.db.delete("submissions", submission._id);
      const disputes = bounded(
        await ctx.db
          .query("disputes")
          .withIndex("by_assignmentId", (q) => q.eq("assignmentId", assignment._id))
          .take(LIMIT + 1),
      );
      for (const dispute of disputes) await ctx.db.delete("disputes", dispute._id);
      await ctx.db.delete("assignments", assignment._id);
    }
    for (const payout of payouts) await ctx.db.delete("payouts", payout._id);
    for (const opportunity of opportunities) {
      const deliverables = bounded(
        await ctx.db
          .query("deliverables")
          .withIndex("by_opportunityId", (q) => q.eq("opportunityId", opportunity._id))
          .take(LIMIT + 1),
      );
      for (const deliverable of deliverables) await ctx.db.delete("deliverables", deliverable._id);
      await ctx.db.delete("opportunities", opportunity._id);
    }
    for (const { creator, user } of creators) {
      await ctx.db.delete("creators", creator._id);
      await ctx.db.delete("users", user._id);
    }
    await ctx.db.delete("campaigns", campaignId);
    await ctx.db.delete("analyticsDemoSeeds", seed._id);
    return { deleted: true };
  },
});
