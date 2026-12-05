import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { apiError } from "./lib/errors";
import { getCampaignCloseEligibility } from "./models/campaignClosure";
import { getCompanyUserByUserId } from "./models/companyUsers";
import { getEmailOwner, normalizeEmail } from "./models/users";

const TITLE = "[Demo] 32-day closing rule";
const MARKER =
  "Synthetic campaign closure fixture v1. No real X post, media, earnings, or payments.";
const LIMIT = 500;
const terms = { fixedFeeCents: 0, cpmRateCents: 0, paymentCapCents: 0 };

async function requireAdmin(ctx: MutationCtx, email: string) {
  const user = await getEmailOwner(ctx, normalizeEmail(email));
  const admin = user ? await getCompanyUserByUserId(ctx, user._id) : null;
  const company = admin ? await ctx.db.get("companies", admin.companyId) : null;
  if (user?.role !== "company" || !user.isActive || admin?.role !== "admin" || !company?.isActive)
    throw apiError("invalid_state", { reason: "seed_company_admin_required" });
  return { admin, company };
}

async function summary(ctx: MutationCtx, campaignId: Id<"campaigns">) {
  const posts = await ctx.db
    .query("posts")
    .withIndex("by_campaignId_and_isActive", (q) => q.eq("campaignId", campaignId))
    .take(2);
  const post = posts[0];
  const eligibility = await getCampaignCloseEligibility(ctx, campaignId);
  if (
    posts.length !== 1 ||
    !post.isActive ||
    !post.isVerified ||
    post.firstVerifiedAt === undefined ||
    post.xPostId !== `closure-demo-${campaignId}` ||
    eligibility.closeAvailableAt === null ||
    eligibility.hasUnknownVerificationTime
  )
    throw apiError("invalid_state", { reason: "closure_demo_changed" });
  return {
    postId: post._id,
    firstVerifiedAt: post.firstVerifiedAt,
    closeAvailableAt: eligibility.closeAvailableAt,
  };
}

/** A local-review fixture only: its fake active post requires X collection to stay disabled. */
export const run = internalMutation({
  args: { companyAdminEmail: v.string() },
  returns: v.object({
    created: v.boolean(),
    companyId: v.id("companies"),
    campaignId: v.id("campaigns"),
    postId: v.id("posts"),
    firstVerifiedAt: v.number(),
    closeAvailableAt: v.number(),
  }),
  handler: async (ctx, args) => {
    if (env.TOMOJI_DEV_SEED !== "true")
      throw apiError("invalid_state", { reason: "dev_seed_disabled" });
    if (env.X_METRICS_SYNC_ENABLED === "true")
      throw apiError("invalid_state", { reason: "closure_demo_sync_enabled" });
    const { admin, company } = await requireAdmin(ctx, args.companyAdminEmail);
    const campaigns = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId", (q) => q.eq("companyId", company._id))
      .take(LIMIT + 1);
    if (campaigns.length > LIMIT)
      throw apiError("invalid_state", { reason: "closure_demo_read_limit" });
    const matches = campaigns.filter((row) => row.title === TITLE || row.description === MARKER);
    if (matches.length > 1) throw apiError("invalid_state", { reason: "closure_demo_ambiguous" });
    const existing = matches[0];
    if (existing) {
      if (existing.description !== MARKER)
        throw apiError("invalid_state", { reason: "closure_demo_title_conflict" });
      if (existing.title !== TITLE || existing.status !== "open")
        throw apiError("invalid_state", { reason: "closure_demo_changed" });
      return {
        created: false,
        companyId: company._id,
        campaignId: existing._id,
        ...(await summary(ctx, existing._id)),
      };
    }

    const now = Date.now();
    const campaignId = await ctx.db.insert("campaigns", {
      companyId: company._id,
      createdBy: admin._id,
      title: TITLE,
      description: MARKER,
      status: "open",
      budgetCents: 0,
    });
    // A paused opportunity keeps the demo out of creator discovery.
    const opportunityId = await ctx.db.insert("opportunities", {
      companyId: company._id,
      campaignId,
      createdBy: admin._id,
      title: "[Demo] Recently verified post",
      description: MARKER,
      isGated: false,
      usesAiReviewDefault: false,
      maxSlots: 1,
      numFilledSlots: 1,
      deadline: Math.ceil(now / 1_800_000) * 1_800_000,
      status: "paused",
      ...terms,
      contentRequirements: "Synthetic post for testing the campaign closing restriction.",
      reviewPolicy: "Local demo only; no creator work is requested.",
    });
    const userId = await ctx.db.insert("users", {
      workosId: `closure_demo_${campaignId}`,
      email: `closure-${campaignId}@tomoji-seed.example`,
      firstName: "Demo",
      lastName: "Creator",
      role: "creator",
      isActive: true,
    });
    const creatorId = await ctx.db.insert("creators", { userId, countryOfResidence: "US" });
    const assignmentId = await ctx.db.insert("assignments", {
      companyId: company._id,
      campaignId,
      opportunityId,
      creatorId,
      ...terms,
      usesAiReview: false,
      status: "active",
    });
    const deliverableId = await ctx.db.insert("deliverables", {
      opportunityId,
      createdBy: admin._id,
      title: "[Demo] Closing rule post",
      description: MARKER,
    });
    const submissionId = await ctx.db.insert("submissions", {
      assignmentId,
      deliverableId,
      draftDescription: MARKER,
      caption: "Synthetic campaign closure demo; not a real published post.",
      usesAiReview: false,
      status: "approved",
      reviewerType: "companyUser",
      reviewedBy: admin._id,
      reviewedAt: now,
    });
    // Bypass verification's earnings initialization: this fixture has no payout or provider work.
    await ctx.db.insert("posts", {
      submissionId,
      campaignId,
      url: `https://tomoji-seed.example/closure/${campaignId}`,
      xPostId: `closure-demo-${campaignId}`,
      isActive: true,
      isVerified: true,
      captionCheck: "match",
      postedAt: now,
      firstVerifiedAt: now,
      earningsTrackingVersion: 1,
    });
    return {
      created: true,
      companyId: company._id,
      campaignId,
      ...(await summary(ctx, campaignId)),
    };
  },
});
