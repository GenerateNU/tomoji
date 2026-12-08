import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import {
  analyticsMetrics,
  analyticsOverview,
  analyticsPostRow,
} from "./campaignAnalyticsValidators";

const nullableNumber = v.union(v.number(), v.null());
const campaignIdentity = v.object({ id: v.id("campaigns"), title: v.string() });
export const companyAnalyticsScope = v.object({
  campaignId: v.optional(v.id("campaigns")),
  from: v.optional(v.union(v.number(), v.null())),
  to: v.optional(v.number()),
});
export type CompanyAnalyticsScope = Infer<typeof companyAnalyticsScope>;
export const companyAnalyticsRange = v.object({
  campaignId: v.optional(v.id("campaigns")),
  from: v.number(),
  to: v.number(),
});
export const companyPerformanceRange = companyAnalyticsRange.extend({
  postedFrom: v.optional(v.union(v.number(), v.null())),
});
export type CompanyAnalyticsRange = Infer<typeof companyAnalyticsRange>;
export type CompanyPerformanceRange = Infer<typeof companyPerformanceRange>;
export const companyAnalyticsCampaign = v.object({
  id: v.union(v.id("campaigns"), v.null()),
  title: v.string(),
  budgetAmount: nullableNumber,
  creatorCount: v.number(),
  postCount: v.number(),
  metrics: analyticsMetrics,
  spentAmount: nullableNumber,
  baseAmount: nullableNumber,
  cpmAmount: nullableNumber,
});
export type CompanyAnalyticsCampaign = Infer<typeof companyAnalyticsCampaign>;
export const companyAnalyticsOverview = analyticsOverview
  .omit("opportunities", "budgetAmount")
  .extend({
    budgetAmount: nullableNumber,
    campaigns: v.array(companyAnalyticsCampaign),
    campaignOptions: v.array(campaignIdentity),
  });
export type CompanyAnalyticsOverview = Infer<typeof companyAnalyticsOverview>;
export const companyAnalyticsPostRow = analyticsPostRow.extend({ campaign: campaignIdentity });
export type CompanyAnalyticsPostRow = Infer<typeof companyAnalyticsPostRow>;
export const companyAnalyticsPostFilters = companyAnalyticsScope.extend({
  paginationOpts: paginationOptsValidator,
  search: v.optional(v.string()),
  creatorId: v.optional(v.id("creators")),
  sort: v.optional(
    v.union(
      v.literal("assignment"),
      v.literal("creator"),
      v.literal("campaign"),
      v.literal("postedAt"),
      v.literal("views"),
      v.literal("spent"),
    ),
  ),
  direction: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
});
export type CompanyAnalyticsPostFilters = Infer<typeof companyAnalyticsPostFilters>;
export const companyAnalyticsPostPage = paginationResultValidator(companyAnalyticsPostRow).extend({
  totalCount: v.number(),
  isPartial: v.boolean(),
});
export type CompanyAnalyticsPostPage = Infer<typeof companyAnalyticsPostPage>;
