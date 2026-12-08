import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";

const nullableNumber = v.union(v.number(), v.null());
export const metricNames = ["views", "likes", "comments", "reposts", "quotes"] as const;
export type Metric = (typeof metricNames)[number];
export const analyticsMetrics = v.object({
  views: nullableNumber,
  likes: nullableNumber,
  comments: nullableNumber,
  reposts: nullableNumber,
  quotes: nullableNumber,
});
export type Metrics = Infer<typeof analyticsMetrics>;
export const metricPoint = v.object({ at: v.number(), metrics: analyticsMetrics });
export type MetricPoint = Infer<typeof metricPoint>;

const opportunityIdentity = v.object({
  id: v.union(v.id("opportunities"), v.null()),
  title: v.string(),
});
export const analyticsOpportunity = opportunityIdentity.extend({
  creatorCount: v.number(),
  postCount: v.number(),
  metrics: analyticsMetrics,
  spentAmount: nullableNumber,
  baseAmount: nullableNumber,
  cpmAmount: nullableNumber,
});
export type Opportunity = Infer<typeof analyticsOpportunity>;
export const analyticsOverview = v.object({
  currency: v.literal("usd"),
  budgetAmount: v.number(),
  spentAmount: nullableNumber,
  baseAmount: nullableNumber,
  cpmAmount: nullableNumber,
  paidPostCount: v.number(),
  postCount: v.number(),
  creatorCount: v.number(),
  metrics: analyticsMetrics,
  updatedAt: nullableNumber,
  trackingStopped: v.boolean(),
  trackingEndsAt: nullableNumber,
  missingMetricPosts: v.number(),
  isPartial: v.boolean(),
  opportunities: v.array(analyticsOpportunity),
  creators: v.array(v.object({ id: v.id("creators"), name: v.string() })),
});
export type Overview = Infer<typeof analyticsOverview>;

export const analyticsRange = v.object({
  campaignId: v.id("campaigns"),
  from: v.number(),
  to: v.number(),
});
export type AnalyticsRange = Infer<typeof analyticsRange>;
export const analyticsSpendHistory = v.object({
  currency: v.literal("usd"),
  points: v.array(v.object({ at: v.number(), spentAmount: nullableNumber })),
  isPartial: v.boolean(),
});
export type SpendHistory = Infer<typeof analyticsSpendHistory>;
export const analyticsPerformanceHistory = v.object({
  points: v.array(metricPoint),
  updatedAt: nullableNumber,
  isPartial: v.boolean(),
});
export type PerformanceHistory = Infer<typeof analyticsPerformanceHistory>;

export const analyticsPostRow = v.object({
  id: v.id("posts"),
  xPostId: v.string(),
  assignmentId: v.union(v.id("assignments"), v.null()),
  deliverableId: v.union(v.id("deliverables"), v.null()),
  submissionId: v.id("submissions"),
  // The approved draft's video, so a row can show a frame rather than a name.
  // Null when the submission behind the post is gone or out of company scope.
  mediaId: v.union(v.id("mediaUploads"), v.null()),
  title: v.string(),
  creator: v.object({
    id: v.union(v.id("creators"), v.null()),
    name: v.string(),
    handle: v.union(v.string(), v.null()),
    profilePictureMediaId: v.union(v.id("mediaUploads"), v.null()),
  }),
  opportunity: opportunityIdentity,
  postedAt: nullableNumber,
  url: v.string(),
  metrics: analyticsMetrics,
  spentAmount: nullableNumber,
  baseAmount: nullableNumber,
  cpmAmount: nullableNumber,
  updatedAt: nullableNumber,
});
export type PostRow = Infer<typeof analyticsPostRow>;
export const analyticsPostSort = v.union(
  v.literal("assignment"),
  v.literal("creator"),
  v.literal("opportunity"),
  v.literal("postedAt"),
  v.literal("views"),
  v.literal("spent"),
);
export const analyticsPostFilters = v.object({
  campaignId: v.id("campaigns"),
  paginationOpts: paginationOptsValidator,
  search: v.optional(v.string()),
  creatorId: v.optional(v.id("creators")),
  sort: v.optional(analyticsPostSort),
  direction: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
});
export type PostFilters = Infer<typeof analyticsPostFilters>;
export const analyticsPostPage = paginationResultValidator(analyticsPostRow).extend({
  totalCount: v.number(),
  isPartial: v.boolean(),
});
export type PostPage = Infer<typeof analyticsPostPage>;
export const analyticsPostLookup = analyticsRange.extend({ postId: v.id("posts") });
export type PostLookup = Infer<typeof analyticsPostLookup>;
export const analyticsPostDetail = analyticsPostRow.extend({
  caption: v.union(v.string(), v.null()),
  mediaId: v.union(v.id("mediaUploads"), v.null()),
  fixedFeeAmount: nullableNumber,
  cpmRateAmount: nullableNumber,
  paymentCapAmount: nullableNumber,
  trackingStartedAt: nullableNumber,
  trackingEndsAt: nullableNumber,
  trackingStopped: v.boolean(),
  canOpenDispute: v.boolean(),
  canViewAssignment: v.boolean(),
  history: v.array(metricPoint),
  isPartial: v.boolean(),
});
export type PostDetail = Infer<typeof analyticsPostDetail>;
