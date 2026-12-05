import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import {
  campaignCounts,
  campaignMetrics,
  campaignUpdate,
  closeCampaign,
  closeExpiredCampaigns,
  continuePausingCampaignOpportunities,
  countCampaigns,
  createCampaign,
  getCampaignMetrics,
  listCampaigns,
  pauseCampaign,
  publishCampaign,
  removeCampaign,
  requireCampaign,
  resumeCampaign,
  updateCampaign,
} from "./models/campaigns";
import { companyAdminMutation, companyMutation, companyQuery } from "./lib/functions";
import schema from "./schema";
import { campaignStatus } from "./schemas/campaigns.schema";

/**
 * Gets a campaign in any status from the caller's company.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 */
export const get = companyQuery({
  args: { campaignId: v.id("campaigns") },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    return await requireCampaign(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/** Lists the caller's company campaigns newest first, optionally filtered by status. */
export const list = companyQuery({
  args: {
    status: v.optional(campaignStatus),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(schema.doc("campaigns")),
  handler: async (ctx, args) => {
    return await listCampaigns(ctx, ctx.membership.companyId, args);
  },
});

/** Counts the caller's company campaigns per status. */
export const counts = companyQuery({
  args: {},
  returns: campaignCounts,
  handler: async (ctx) => {
    return await countCampaigns(ctx, ctx.membership.companyId);
  },
});

/**
 * A campaign's X views and transferred spend. Views refresh with the daily X sync.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 */
export const metrics = companyQuery({
  args: { campaignId: v.id("campaigns") },
  returns: campaignMetrics,
  handler: async (ctx, args) => {
    return await getCampaignMetrics(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/**
 * Updates the editable details of a campaign in the caller's company.
 * Open to any company member until the company-admin builder is available.
 * Omitted fields stay unchanged; `endsAt: null` removes the end date.
 * Supplied end dates must fall on exact :00/:30 UTC boundaries.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @throws `invalid_state` if the campaign is closed, or for blank fields, an invalid budget or schedule,
 * or an end date before an existing opportunity deadline.
 * @returns the updated campaign document.
 */
export const update = companyAdminMutation({
  args: { campaignId: v.id("campaigns"), ...campaignUpdate.fields },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    const { campaignId, ...fields } = args;
    return await updateCampaign(ctx, campaignId, ctx.membership.companyId, fields);
  },
});

/**
 * Removes an empty draft in the caller's company.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @throws `invalid_state` if the campaign is not a draft or has any opportunities.
 * @returns the removed campaign's id.
 */
export const remove = companyAdminMutation({
  args: { campaignId: v.id("campaigns") },
  returns: v.id("campaigns"),
  handler: async (ctx, args) => {
    return await removeCampaign(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/**
 * Publishes a valid draft in the caller's company.
 * Any end date must be a future :00/:30 UTC boundary.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @throws `invalid_state` if it is not a draft, has invalid details, or has expired.
 * @returns the updated campaign document.
 */
export const publish = companyMutation({
  args: { campaignId: v.id("campaigns") },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    return await publishCampaign(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/**
 * Pauses an open campaign and its open opportunities, preserving drafts and closed opportunities.
 * Large campaigns finish in scheduled batches; resume is blocked until that work completes.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @throws `invalid_state` if the campaign is not open.
 * @returns the updated campaign document.
 */
export const pause = companyMutation({
  args: { campaignId: v.id("campaigns") },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    const campaign = await pauseCampaign(ctx, args.campaignId, ctx.membership.companyId);
    if (campaign.isPausingOpportunities === true) {
      await ctx.scheduler.runAfter(0, internal.campaigns.continuePausingOpportunities, {
        campaignId: args.campaignId,
      });
    }
    return campaign;
  },
});

/**
 * Resumes a valid paused campaign without changing its opportunities or assignments.
 * Any end date must be a future :00/:30 UTC boundary.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @throws `invalid_state` if it is not paused, is still pausing opportunities, has invalid details, or has expired.
 * @returns the updated campaign document.
 */
export const resume = companyMutation({
  args: { campaignId: v.id("campaigns") },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    return await resumeCampaign(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/**
 * Closes a draft, open, or paused campaign, preserving its opportunities and assignments.
 * An already-closed campaign is a successful no-op.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `not_found` if the campaign is missing or belongs to another company.
 * @returns the closed campaign document, including for an already-closed campaign.
 */
export const close = companyMutation({
  args: { campaignId: v.id("campaigns") },
  returns: schema.doc("campaigns"),
  handler: async (ctx, args) => {
    return await closeCampaign(ctx, args.campaignId, ctx.membership.companyId);
  },
});

/**
 * Creates a draft or open campaign for the caller's company.
 * Optional end dates must fall on exact :00/:30 UTC boundaries.
 * Open to any company member until the company-admin builder is available.
 *
 * @throws `invalid_state` for blank brief fields or an invalid budget or schedule.
 * @returns the new campaign's id.
 */
export const create = companyAdminMutation({
  args: schema
    .doc("campaigns")
    .omit("_id", "_creationTime", "companyId", "createdBy", "isPausingOpportunities")
    .extend({ status: v.union(v.literal("draft"), v.literal("open")) }).fields,
  returns: v.id("campaigns"),
  handler: async (ctx, args) => {
    return await createCampaign(ctx, {
      ...args,
      companyId: ctx.membership.companyId,
      createdBy: ctx.membership._id,
    });
  },
});

/** Finishes an already-authorized campaign pause without reopening any opportunities. */
export const continuePausingOpportunities = internalMutation({
  args: { campaignId: v.id("campaigns") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const shouldContinue = await continuePausingCampaignOpportunities(ctx, args.campaignId);
    if (shouldContinue) {
      await ctx.scheduler.runAfter(0, internal.campaigns.continuePausingOpportunities, args);
    }
    return null;
  },
});

/** Closes a bounded batch of expired campaigns and continues until the backlog is drained. */
export const closeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const shouldContinue = await closeExpiredCampaigns(ctx);
    if (shouldContinue) {
      await ctx.scheduler.runAfter(0, internal.campaigns.closeExpired, {});
    }
    return null;
  },
});
