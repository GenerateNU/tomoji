import type { AnalyticsOpportunity, AnalyticsPost, Metric } from "./types";

export const METRICS: Metric[] = ["views", "likes", "comments", "reposts", "quotes"];

export function formatMoney(amount: number, currency: string) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: amount % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}

export function formatCount(value: number) {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

/** Presentation-only rollups of the complete sample dataset, never a page of live results. */
export function summarizePosts(posts: AnalyticsPost[]) {
  const metrics: Record<Metric, number> = {
    views: 0,
    likes: 0,
    comments: 0,
    reposts: 0,
    quotes: 0,
  };
  let baseAmount = 0;
  let cpmAmount = 0;
  const creators = new Set<string>();
  for (const post of posts) {
    for (const metric of METRICS) metrics[metric] += post.metrics[metric];
    baseAmount += post.baseAmount;
    cpmAmount += post.cpmAmount;
    creators.add(post.creator.id);
  }
  return {
    metrics,
    baseAmount,
    cpmAmount,
    spentAmount: baseAmount + cpmAmount,
    postCount: posts.length,
    creatorCount: creators.size,
  };
}

export function groupOpportunities(posts: AnalyticsPost[], catalog?: AnalyticsOpportunity[]) {
  const opportunities = new Map(catalog?.map((opportunity) => [opportunity.id, opportunity]));
  const groups = new Map<string, AnalyticsPost[]>();
  for (const post of posts) {
    if (!opportunities.has(post.opportunity.id))
      opportunities.set(post.opportunity.id, post.opportunity);
    const group = groups.get(post.opportunity.id) ?? [];
    group.push(post);
    groups.set(post.opportunity.id, group);
  }
  return [...opportunities.values()].map((opportunity) => {
    const totals = summarizePosts(groups.get(opportunity.id) ?? []);
    return {
      ...opportunity,
      ...totals,
      creatorCount:
        catalog?.find((item) => item.id === opportunity.id)?.creatorCount ?? totals.creatorCount,
    };
  });
}
