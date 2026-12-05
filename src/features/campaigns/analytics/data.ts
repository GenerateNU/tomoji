import type { AnalyticsOpportunity, AnalyticsPost, Metric } from "./types";

export const METRICS: Metric[] = ["views", "likes", "comments", "reposts", "quotes"];
export const ANALYTICS_DAY = 86_400_000;

/** UTC buckets stay fixed across renders and do not depend on browser timezone. */
export function analyticsRange(now: number, days: number) {
  const to = (Math.floor(now / ANALYTICS_DAY) + 1) * ANALYTICS_DAY;
  return { from: to - days * ANALYTICS_DAY, to };
}

export function spendRange(now: number, weeks: number) {
  const today = Math.floor(now / ANALYTICS_DAY) * ANALYTICS_DAY;
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * ANALYTICS_DAY;
  return {
    from: monday - (weeks - 1) * 7 * ANALYTICS_DAY,
    to: today + ANALYTICS_DAY,
  };
}

export function freshnessLabel(updatedAt: number | null, now: number, trackingStopped = false) {
  if (updatedAt === null) return "No metrics collected yet";
  if (trackingStopped) {
    // Match Analytics' UTC dates, including observations close to midnight.
    const date = new Date(updatedAt);
    const day = date.getUTCDate();
    const suffix =
      day >= 11 && day <= 13
        ? "th"
        : day % 10 === 1
          ? "st"
          : day % 10 === 2
            ? "nd"
            : day % 10 === 3
              ? "rd"
              : "th";
    const month = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(date);
    return `Updated last at ${month} ${day}${suffix} ${date.getUTCFullYear()}`;
  }
  const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  if (minutes < 10) return "Updated just now";
  if (minutes < 60) return `Updated ${Math.floor(minutes / 10) * 10} mins ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `Updated ${days} ${days === 1 ? "day" : "days"} ago`;
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return `Updated ${weeks} ${weeks === 1 ? "week" : "weeks"} ago`;
  }
  // Match the app's relative-time convention: approximate 30-day months, 365-day years.
  if (days < 365) {
    const months = Math.floor(days / 30);
    return `Updated ${months} ${months === 1 ? "month" : "months"} ago`;
  }
  const years = Math.floor(days / 365);
  return `Updated ${years} ${years === 1 ? "year" : "years"} ago`;
}

export function formatMetric(value: number | null) {
  return value === null ? "—" : formatCount(value);
}

export function formatAmount(value: number | null, currency: string) {
  return value === null ? "—" : formatMoney(value, currency);
}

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
