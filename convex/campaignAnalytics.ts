import { v } from "convex/values";
import { companyQuery } from "./lib/functions";
import {
  getCampaignAnalyticsOverview,
  listCampaignAnalyticsPosts,
} from "./models/campaignAnalytics";
import {
  getCampaignPerformanceHistory,
  getCampaignSpendHistory,
} from "./models/campaignAnalyticsHistory";
import { getCampaignAnalyticsPost } from "./models/campaignAnalyticsPost";
import {
  analyticsOverview,
  analyticsPerformanceHistory,
  analyticsPostDetail,
  analyticsPostFilters,
  analyticsPostLookup,
  analyticsPostPage,
  analyticsRange,
  analyticsSpendHistory,
} from "./models/campaignAnalyticsValidators";

/** Current verified-post performance and all successful campaign payments, independently of pagination. */
export const overview = companyQuery({
  args: { campaignId: v.id("campaigns") },
  returns: analyticsOverview,
  handler: async (ctx, { campaignId }) =>
    await getCampaignAnalyticsOverview(ctx, ctx.membership.companyId, campaignId),
});

/** Successful payments bucketed by transfer time into UTC weeks; from/to are day boundaries. */
export const spendHistory = companyQuery({
  args: analyticsRange.fields,
  returns: analyticsSpendHistory,
  handler: async (ctx, args) => await getCampaignSpendHistory(ctx, ctx.membership.companyId, args),
});

/** Last recorded cumulative totals per UTC day; unknown and regressing views remain gaps. */
export const performanceHistory = companyQuery({
  args: analyticsRange.fields,
  returns: analyticsPerformanceHistory,
  handler: async (ctx, args) =>
    await getCampaignPerformanceHistory(ctx, ctx.membership.companyId, args),
});

/** Joined current verified posts. Filter/sort runs over the bounded campaign dataset before pagination. */
export const listPosts = companyQuery({
  args: analyticsPostFilters.fields,
  returns: analyticsPostPage,
  handler: async (ctx, args) =>
    await listCampaignAnalyticsPosts(ctx, ctx.membership.companyId, args),
});

/** Company post detail, actual history, saved submission media, and permission-aware actions. */
export const getPost = companyQuery({
  args: analyticsPostLookup.fields,
  returns: analyticsPostDetail,
  handler: async (ctx, args) =>
    await getCampaignAnalyticsPost(ctx, ctx.membership.companyId, ctx.membership.role, args),
});
