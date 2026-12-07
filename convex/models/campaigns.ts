import type { PaginationOptions, PaginationResult, WithoutSystemFields } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { requireNonBlank, isHalfHourTimestamp } from "../lib/validation";
import schema from "../schema";
import { notifyCompanyUser } from "./notifications";
import { applyOpportunityPause } from "./opportunities";

export const campaignUpdate = schema
  .doc("campaigns")
  .pick("title", "description", "budgetCents", "startsAt")
  .partial()
  .extend({ endsAt: v.optional(v.union(v.number(), v.null())) });

export type CampaignUpdate = Infer<typeof campaignUpdate>;

/** Returns a campaign, or throws `not_found` if it is missing or belongs to another company. */
export async function requireCampaign(
  ctx: QueryCtx | MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Doc<"campaigns">> {
  const campaign = await ctx.db.get("campaigns", campaignId);
  if (campaign === null || campaign.companyId !== companyId) {
    throw apiError("not_found", { campaignId });
  }
  return campaign;
}

/** Returns one page of a company's campaigns, newest first, optionally filtered by status. */
export async function listCampaigns(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  options: { status?: Doc<"campaigns">["status"]; paginationOpts: PaginationOptions },
): Promise<PaginationResult<Doc<"campaigns">>> {
  const status = options.status;
  const campaigns =
    status === undefined
      ? ctx.db.query("campaigns").withIndex("by_companyId", (q) => q.eq("companyId", companyId))
      : ctx.db
          .query("campaigns")
          .withIndex("by_companyId_and_status", (q) =>
            q.eq("companyId", companyId).eq("status", status),
          );

  return await campaigns.order("desc").paginate(options.paginationOpts);
}

/** Convex has no count API, so each status count stops here. */
export const CAMPAIGN_COUNT_CAP = 100;

const campaignCount = v.object({
  value: v.number(),
  capped: v.boolean(),
});

export const campaignCounts = v.object({
  draft: campaignCount,
  open: campaignCount,
  closed: campaignCount,
});

/** A company's campaign count per status. */
export async function countCampaigns(
  ctx: QueryCtx,
  companyId: Id<"companies">,
): Promise<Infer<typeof campaignCounts>> {
  const count = async (status: Doc<"campaigns">["status"]) => {
    const rows = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId_and_status", (q) =>
        q.eq("companyId", companyId).eq("status", status),
      )
      .take(CAMPAIGN_COUNT_CAP + 1);
    return {
      value: Math.min(rows.length, CAMPAIGN_COUNT_CAP),
      capped: rows.length > CAMPAIGN_COUNT_CAP,
    };
  };
  const [draft, open, closed] = await Promise.all([count("draft"), count("open"), count("closed")]);
  return { draft, open, closed };
}

const METRICS_POST_LIMIT = 500;
const METRICS_PAYOUT_LIMIT = 1_000;

export const campaignMetrics = v.object({
  /** Latest X views across verified, active posts that have synced. */
  views: v.number(),
  /** Verified posts the daily X sync hasn't measured yet. */
  postsWithoutMetrics: v.number(),
  /** USD cents transferred to creators. */
  spendCents: v.number(),
  isPartial: v.boolean(),
});

/** A campaign's views from the X sync and spend from transferred payouts. */
export async function getCampaignMetrics(
  ctx: QueryCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Infer<typeof campaignMetrics>> {
  await requireCampaign(ctx, campaignId, companyId);
  const [posts, payouts] = await Promise.all([
    ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_isActive", (q) =>
        q.eq("campaignId", campaignId).eq("isActive", true),
      )
      .take(METRICS_POST_LIMIT + 1),
    ctx.db
      .query("payouts")
      .withIndex("by_campaignId_and_paymentStatus", (q) =>
        q.eq("campaignId", campaignId).eq("paymentStatus", "transferred"),
      )
      .take(METRICS_PAYOUT_LIMIT + 1),
  ]);
  const verified = posts.slice(0, METRICS_POST_LIMIT).filter((post) => post.isVerified);
  return {
    views: verified.reduce((sum, post) => sum + (post.views ?? 0), 0),
    postsWithoutMetrics: verified.filter((post) => post.views === undefined).length,
    // Charging only accepts USD payouts.
    spendCents: payouts
      .slice(0, METRICS_PAYOUT_LIMIT)
      .filter((payout) => payout.currency === "usd")
      .reduce((sum, payout) => sum + payout.amount, 0),
    isPartial: posts.length > METRICS_POST_LIMIT || payouts.length > METRICS_PAYOUT_LIMIT,
  };
}

/** Updates and returns an editable campaign, preserving child deadlines and agreed terms. */
export async function updateCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
  fields: CampaignUpdate,
): Promise<Doc<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status === "closed") {
    throw apiError("invalid_state", { reason: "campaign_closed" });
  }
  const patch: Partial<Pick<Doc<"campaigns">, keyof CampaignUpdate>> = {};

  for (const field of ["title", "description"] as const) {
    const value = fields[field];
    if (value !== undefined) {
      patch[field] = requireNonBlank(value, `campaign_${field}`);
    }
  }
  if (fields.budgetCents !== undefined) {
    patch.budgetCents = fields.budgetCents;
  }
  if (fields.startsAt !== undefined) {
    patch.startsAt = fields.startsAt;
  }
  if (fields.endsAt !== undefined) {
    patch.endsAt = fields.endsAt ?? undefined;
  }

  const updated = { ...campaign, ...patch };
  if (fields.endsAt === null) delete updated.endsAt;
  validateCampaignBudgetAndSchedule(updated);
  const endsAt = fields.endsAt;
  // Unrelated edits preserve legacy end dates without rounding or rejecting them.
  if (typeof endsAt === "number") {
    validateCampaignEndTime(endsAt);
  }
  if (typeof endsAt === "number" && endsAt !== campaign.endsAt) {
    const opportunity = await ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_deadline", (q) =>
        q.eq("campaignId", campaignId).gt("deadline", endsAt),
      )
      .first();
    if (opportunity !== null) {
      throw apiError("invalid_state", { reason: "end_before_opportunity_deadline" });
    }
  }
  await ctx.db.patch("campaigns", campaignId, patch);
  return updated;
}

/** Removes only a draft with no opportunities, preserving campaigns that have been used. */
export async function removeCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Id<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status !== "draft") {
    throw apiError("invalid_state", { reason: "campaign_not_draft" });
  }

  const opportunity = await ctx.db
    .query("opportunities")
    .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaignId))
    .first();
  if (opportunity !== null) {
    throw apiError("invalid_state", { reason: "campaign_has_opportunities" });
  }

  await ctx.db.delete("campaigns", campaignId);
  return campaignId;
}

/** Validates a draft and opens it without changing its details or child opportunities. */
export async function publishCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Doc<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status !== "draft") {
    throw apiError("invalid_state", { reason: "campaign_not_draft" });
  }

  validateCampaignForOpening(campaign);
  await ctx.db.patch("campaigns", campaignId, { status: "open" });
  return { ...campaign, status: "open" };
}

/** Pauses an open campaign and its first batch of open opportunities, returning the updated campaign. */
export async function pauseCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Doc<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status !== "open") {
    throw apiError("invalid_state", { reason: "campaign_not_open" });
  }

  const shouldContinue = await pauseOpenOpportunities(ctx, campaignId);
  await ctx.db.patch("campaigns", campaignId, {
    status: "paused",
    isPausingOpportunities: shouldContinue,
  });
  return { ...campaign, status: "paused", isPausingOpportunities: shouldContinue };
}

/** Completes a started pause even if the campaign has since closed; stale calls are harmless. */
export async function continuePausingCampaignOpportunities(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
): Promise<boolean> {
  const campaign = await ctx.db.get("campaigns", campaignId);
  if (campaign?.isPausingOpportunities !== true) {
    return false;
  }

  const shouldContinue = await pauseOpenOpportunities(ctx, campaignId);
  if (!shouldContinue) {
    await ctx.db.patch("campaigns", campaignId, { isPausingOpportunities: false });
  }
  return shouldContinue;
}

/** Reopens a valid paused campaign, preserving individual opportunity and assignment states. */
export async function resumeCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Doc<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status !== "paused") {
    throw apiError("invalid_state", { reason: "campaign_not_paused" });
  }
  if (campaign.isPausingOpportunities === true) {
    throw apiError("invalid_state", { reason: "campaign_pause_in_progress" });
  }

  validateCampaignForOpening(campaign);
  await ctx.db.patch("campaigns", campaignId, { status: "open" });
  return { ...campaign, status: "open" };
}

/** Closes an owned campaign once, preserving its details, opportunities, and assignments. */
export async function closeCampaign(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
  companyId: Id<"companies">,
): Promise<Doc<"campaigns">> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  if (campaign.status === "closed") {
    return campaign;
  }

  await ctx.db.patch("campaigns", campaignId, { status: "closed" });
  return { ...campaign, status: "closed" };
}

/** Closes up to 50 expired campaigns per eligible status; true means another batch may remain. */
export async function closeExpiredCampaigns(ctx: MutationCtx): Promise<boolean> {
  const now = Date.now();
  const batchSize = 50;
  let shouldContinue = false;

  for (const status of ["open", "paused"] as const) {
    const campaigns = await ctx.db
      .query("campaigns")
      .withIndex("by_status_and_endsAt", (q) =>
        // Missing end dates sort first; exclude them from the index range.
        q.eq("status", status).gt("endsAt", undefined).lte("endsAt", now),
      )
      .take(batchSize);

    for (const campaign of campaigns) {
      await ctx.db.patch("campaigns", campaign._id, { status: "closed" });
      // A manual close is the company's own action; only the end-date close is news to them.
      await notifyCompanyUser(ctx, campaign.createdBy, {
        type: "campaignClosed",
        title: `${campaign.title} ended`,
        target: { kind: "campaign", campaignId: campaign._id },
      });
    }
    if (campaigns.length === batchSize) {
      shouldContinue = true;
    }
  }

  return shouldContinue;
}

/**
 * Creates a draft or open campaign with a trimmed, nonblank brief.
 *
 * @throws `invalid_state` for blank brief fields, an invalid initial status or budget,
 * nonfinite timestamps, an end that is not after the start, or an end off the half-hour grid.
 */
export async function createCampaign(
  ctx: MutationCtx,
  campaign: Omit<WithoutSystemFields<Doc<"campaigns">>, "isPausingOpportunities">,
): Promise<Id<"campaigns">> {
  if (campaign.status !== "draft" && campaign.status !== "open") {
    throw apiError("invalid_state", { reason: "invalid_status" });
  }
  validateCampaignBudgetAndSchedule(campaign);
  validateCampaignEndTime(campaign.endsAt);

  return await ctx.db.insert("campaigns", {
    ...campaign,
    title: requireNonBlank(campaign.title, "campaign_title"),
    description: requireNonBlank(campaign.description, "campaign_description"),
  });
}

async function pauseOpenOpportunities(
  ctx: MutationCtx,
  campaignId: Id<"campaigns">,
): Promise<boolean> {
  const batchSize = 50;
  const opportunities = await ctx.db
    .query("opportunities")
    .withIndex("by_campaignId_and_status", (q) =>
      q.eq("campaignId", campaignId).eq("status", "open"),
    )
    .take(batchSize + 1);

  for (const opportunity of opportunities.slice(0, batchSize)) {
    await applyOpportunityPause(ctx, opportunity);
  }
  return opportunities.length > batchSize;
}

function validateCampaignForOpening(campaign: Doc<"campaigns">): void {
  validateCampaignBudgetAndSchedule(campaign);
  for (const field of ["title", "description"] as const) {
    requireNonBlank(campaign[field], `campaign_${field}`);
  }
  if (campaign.endsAt !== undefined && campaign.endsAt <= Date.now()) {
    throw apiError("invalid_state", { reason: "campaign_expired" });
  }
  validateCampaignEndTime(campaign.endsAt);
}

/** Requires supplied end dates to match the cron's exact :00/:30 UTC boundaries. */
function validateCampaignEndTime(endsAt: number | undefined): void {
  if (endsAt !== undefined && !isHalfHourTimestamp(endsAt)) {
    throw apiError("invalid_state", { reason: "invalid_end_time" });
  }
}

function validateCampaignBudgetAndSchedule(
  campaign: Pick<Doc<"campaigns">, "budgetCents" | "startsAt" | "endsAt">,
): void {
  if (!Number.isSafeInteger(campaign.budgetCents) || campaign.budgetCents < 0) {
    throw apiError("invalid_state", { reason: "invalid_budget" });
  }
  if (
    !Number.isFinite(campaign.startsAt) ||
    (campaign.endsAt !== undefined && !Number.isFinite(campaign.endsAt))
  ) {
    throw apiError("invalid_state", { reason: "invalid_schedule" });
  }
  if (campaign.endsAt !== undefined && campaign.endsAt <= campaign.startsAt) {
    throw apiError("invalid_state", { reason: "end_not_after_start" });
  }
}
