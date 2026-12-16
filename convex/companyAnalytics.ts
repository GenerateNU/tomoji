import { companyQuery } from "./lib/functions";
import { getCompanyAnalyticsOverview, listCompanyAnalyticsPosts } from "./models/companyAnalytics";
import {
  getCompanyPerformanceHistory,
  getCompanySpendHistory,
} from "./models/companyAnalyticsHistory";
import {
  analyticsPerformanceHistory,
  analyticsSpendHistory,
} from "./models/campaignAnalyticsValidators";
import {
  companyAnalyticsOverview,
  companyAnalyticsPostFilters,
  companyAnalyticsPostPage,
  companyAnalyticsRange,
  companyAnalyticsScope,
  companyPerformanceRange,
} from "./models/companyAnalyticsValidators";

/** Current verified-post totals and successful transfers for the authenticated company. */
export const overview = companyQuery({
  args: companyAnalyticsScope.fields,
  returns: companyAnalyticsOverview,
  handler: async (ctx, args) =>
    await getCompanyAnalyticsOverview(ctx, ctx.membership.companyId, args),
});
/** UTC transfer weeks, independent of the summary Period filter. */
export const spendHistory = companyQuery({
  args: companyAnalyticsRange.fields,
  returns: analyticsSpendHistory,
  handler: async (ctx, args) => await getCompanySpendHistory(ctx, ctx.membership.companyId, args),
});
/** Recorded daily cumulative counters; collection and earnings rules remain unchanged. */
export const performanceHistory = companyQuery({
  args: companyPerformanceRange.fields,
  returns: analyticsPerformanceHistory,
  handler: async (ctx, args) =>
    await getCompanyPerformanceHistory(ctx, ctx.membership.companyId, args),
});
/** Globally filtered/sorted current posts with filter-bound pagination. */
export const listPosts = companyQuery({
  args: companyAnalyticsPostFilters.fields,
  returns: companyAnalyticsPostPage,
  handler: async (ctx, args) =>
    await listCompanyAnalyticsPosts(ctx, ctx.membership.companyId, args),
});
