/** Presentation contract for campaign analytics; amounts are currency minor units. */
export type Metric = "views" | "likes" | "comments" | "reposts" | "quotes";

export type AnalyticsOpportunity = {
  id: string;
  title: string;
  budgetAmount: number;
  /** Assigned creators, including those who have not published a post. */
  creatorCount: number;
};

export type MetricPoint = { at: number; metrics: Record<Metric, number> };

export type AnalyticsPost = {
  id: string;
  title: string;
  creator: { id: string; name: string; handle: string };
  opportunity: AnalyticsOpportunity;
  postedAt: number;
  caption: string;
  metrics: Record<Metric, number>;
  baseAmount: number;
  cpmAmount: number;
  cpmRateAmount: number;
  paymentCapAmount: number;
  trackingEndsAt: number;
  /** Cumulative post metrics through each day. */
  history: MetricPoint[];
  /** Absent for sample posts, which have no real external destination or media. */
  url?: string;
  mediaUrl?: string;
};

export type AnalyticsPoint = {
  /** Start of the UTC week. */
  at: number;
  /** Spending during this week, not a cumulative amount. */
  spentAmount: number;
};

export type CampaignAnalyticsData = {
  currency: string;
  budgetAmount: number;
  updatedAt: number;
  opportunities: AnalyticsOpportunity[];
  posts: AnalyticsPost[];
  history: AnalyticsPoint[];
  /** Daily activity, not cumulative totals. */
  dailyMetrics: MetricPoint[];
};
