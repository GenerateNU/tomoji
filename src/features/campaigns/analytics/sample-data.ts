import { METRICS } from "./data";
import type {
  AnalyticsPost,
  AnalyticsOpportunity,
  CampaignAnalyticsData,
  Metric,
  MetricPoint,
} from "./types";

// Designer-sandbox fixtures only. Never written to Convex or used to calculate earnings.
const DAY = 86400000;
const snapshotAt = Date.parse("2026-12-02T12:00:00Z");
const opportunities: AnalyticsOpportunity[] = [
  {
    id: "sample-walkthrough",
    title: "Opus walkthrough",
    budgetAmount: 2500000,
    creatorCount: 2,
  },
  {
    id: "sample-launch",
    title: "Opus 5.5 launch thread",
    budgetAmount: 2500000,
    creatorCount: 2,
  },
  {
    id: "sample-tips",
    title: "Prompt engineering tips",
    budgetAmount: 2500000,
    creatorCount: 0,
  },
];

const emptyMetrics = (): Record<Metric, number> => ({
  views: 0,
  likes: 0,
  comments: 0,
  reposts: 0,
  quotes: 0,
});

/** Distribute fixed fixture totals over time to keep the preview's views consistent. */
function postHistory(postedAt: number, metrics: Record<Metric, number>): MetricPoint[] {
  const days = Math.floor((snapshotAt - postedAt) / DAY) + 1;
  return Array.from({ length: days }, (_, index) => {
    const factor = (1 - Math.exp(-(index + 1) / 3)) / (1 - Math.exp(-days / 3));
    const cumulative = emptyMetrics();
    for (const metric of METRICS) cumulative[metric] = Math.round(metrics[metric] * factor);
    return { at: postedAt + index * DAY, metrics: cumulative };
  });
}

const posts: AnalyticsPost[] = [
  {
    id: "sample-priya-debugging",
    title: "Debugging with Opus",
    creator: { id: "sample-priya", name: "Priya Raman", handle: "priyacodes" },
    opportunity: opportunities[0],
    postedAt: Date.parse("2026-11-27T12:00:00Z"),
    caption: "Watch Opus find a race condition I’d been chasing for a week. #ad",
    metrics: {
      views: 53200,
      likes: 1649,
      comments: 213,
      reposts: 319,
      quotes: 64,
    },
    baseAmount: 30000,
    cpmAmount: 13300,
    cpmRateAmount: 250,
    paymentCapAmount: 120000,
    trackingEndsAt: Date.parse("2026-12-27T12:00:00Z"),
    history: [],
  },
  {
    id: "sample-linda-launch",
    title: "Launch-day thread",
    creator: {
      id: "sample-linda",
      name: "Linda Alvarez",
      handle: "lindabuilds",
    },
    opportunity: opportunities[1],
    postedAt: Date.parse("2026-11-17T12:00:00Z"),
    caption: "A few ways Opus 5.5 changed my day-to-day development workflow. #ad",
    metrics: {
      views: 143000,
      likes: 4433,
      comments: 572,
      reposts: 858,
      quotes: 172,
    },
    baseAmount: 15000,
    cpmAmount: 28500,
    cpmRateAmount: 200,
    paymentCapAmount: 43500,
    trackingEndsAt: Date.parse("2026-12-17T12:00:00Z"),
    history: [],
  },
  {
    id: "sample-noor-launch",
    title: "Launch-day thread",
    creator: { id: "sample-noor", name: "Noor Haddad", handle: "noorbuilds" },
    opportunity: opportunities[1],
    postedAt: Date.parse("2026-11-16T12:00:00Z"),
    caption: "Putting Opus 5.5 to work on a real project. Here’s what I learned. #ad",
    metrics: {
      views: 463000,
      likes: 14353,
      comments: 1852,
      reposts: 2778,
      quotes: 555,
    },
    baseAmount: 15000,
    cpmAmount: 45000,
    cpmRateAmount: 100,
    paymentCapAmount: 60000,
    trackingEndsAt: Date.parse("2026-12-16T12:00:00Z"),
    history: [],
  },
].map((post) => ({
  ...post,
  history: postHistory(post.postedAt, post.metrics),
}));

const dailyMetrics: MetricPoint[] = Array.from({ length: 42 }, (_, index) => {
  const at = snapshotAt - (41 - index) * DAY;
  const metrics = emptyMetrics();
  for (const post of posts) {
    const currentIndex = post.history.findIndex((point) => point.at === at);
    if (currentIndex < 0) continue;
    for (const metric of METRICS) {
      metrics[metric] +=
        post.history[currentIndex].metrics[metric] -
        (post.history[currentIndex - 1]?.metrics[metric] ?? 0);
    }
  }
  return { at, metrics };
});

export const sampleAnalytics: CampaignAnalyticsData = {
  currency: "USD",
  budgetAmount: 2500000,
  updatedAt: snapshotAt,
  opportunities,
  posts,
  history: Array.from({ length: 12 }, (_, index) => ({
    at: Date.parse("2026-09-14T00:00:00Z") + index * 7 * DAY,
    spentAmount: [92700, 48900, 5200][index - 9] ?? 0,
  })),
  dailyMetrics,
};

export const emptyAnalytics: CampaignAnalyticsData = {
  currency: "USD",
  budgetAmount: 2500000,
  updatedAt: snapshotAt,
  opportunities: [],
  posts: [],
  history: [],
  dailyMetrics: [],
};
