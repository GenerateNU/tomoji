import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Id } from "@convex/_generated/dataModel";
import type {
  CompanyAnalyticsOverview,
  CompanyAnalyticsPostFilters,
  CompanyAnalyticsPostRow,
} from "@convex/models/companyAnalyticsValidators";
import type { Metrics } from "@convex/models/campaignAnalyticsValidators";
import { ANALYTICS_DAY } from "@/features/campaigns/analytics/data";
import { sampleAnalytics } from "@/features/campaigns/analytics/sample-data";
import {
  fixture as campaignFixture,
  useQuery as useCampaignQuery,
} from "./campaign-analytics-convex";
export {
  useAction,
  useMutation,
  usePaginatedQuery,
  useConvexAuth,
} from "./campaign-analytics-convex";

const now = Date.now();
let version = 0;
const listeners = new Set<() => void>();
const queries: { name: string; args: unknown }[] = [];
export const fixture = {
  mode: new URLSearchParams(location.search).get("scenario") ?? "company",
  get queries() {
    return [...queries, ...campaignFixture.queries];
  },
  get operations() {
    return campaignFixture.operations;
  },
  setMode(mode: string) {
    this.mode = mode;
    campaignFixture.setMode(mode);
    version++;
    listeners.forEach((listener) => listener());
  },
};
const campaigns = [
  {
    id: "campaign1" as Id<"campaigns">,
    title: "Opus 5.5",
    budgetAmount: 2_500_000,
  },
  {
    id: "campaign2" as Id<"campaigns">,
    title: "Sonnet 5.5",
    budgetAmount: 1_000_000,
  },
];
const zeroMetrics = (): Metrics => ({
  views: 0,
  likes: 0,
  comments: 0,
  reposts: 0,
  quotes: 0,
});
const times = ["2026-12-05T12:00:00Z", "2026-12-01T12:00:00Z", "2026-11-20T12:00:00Z"].map(
  Date.parse,
);
const posts: CompanyAnalyticsPostRow[] = sampleAnalytics.posts.map((post, index) => ({
  ...post,
  id: post.id as Id<"posts">,
  xPostId: `190000000000${index}`,
  assignmentId: `assignment-${post.id}` as Id<"assignments">,
  deliverableId: `deliverable-${post.id}` as Id<"deliverables">,
  submissionId: `submission-${post.id}` as Id<"submissions">,
  // The sample rows carry no media; tiles show their own placeholder.
  mediaId: null,
  postedAt: times[index],
  creator: {
    ...post.creator,
    id: post.creator.id as Id<"creators">,
    profilePictureMediaId: null,
  },
  opportunity: {
    id: post.opportunity.id as Id<"opportunities">,
    title: post.opportunity.title,
  },
  campaign: {
    id: campaigns[index === 0 ? 0 : 1].id,
    title: campaigns[index === 0 ? 0 : 1].title,
  },
  spentAmount: post.baseAmount + post.cpmAmount,
  updatedAt: now - 7_200_000,
  url: `https://x.com/${post.creator.handle}/status/1900000000001`,
}));
const payments = [
  ...posts.map((post) => ({
    campaignId: post.campaign.id,
    at: post.postedAt!,
    baseAmount: post.baseAmount!,
    cpmAmount: post.cpmAmount!,
  })),
  // Historical money remains included even though this post is no longer current.
  {
    campaignId: campaigns[0].id,
    at: Date.parse("2026-12-04T12:00:00Z"),
    baseAmount: 20_000,
    cpmAmount: 0,
  },
];
type Filters = {
  campaignId?: Id<"campaigns">;
  from?: number | null;
  to?: number;
};
function inRange(at: number | null, filters: Filters) {
  if (at === null) return filters.from == null && filters.to === undefined;
  return (
    (filters.from == null || at >= filters.from) && (filters.to === undefined || at < filters.to)
  );
}
function currentPosts(filters: Filters) {
  if (["empty", "first"].includes(fixture.mode)) return [];
  const rows =
    fixture.mode === "undated"
      ? [
          ...posts,
          { ...posts[2], id: "legacy-post" as Id<"posts">, title: "Legacy post", postedAt: null },
        ]
      : posts;
  return rows.filter(
    (post) =>
      (!filters.campaignId || post.campaign.id === filters.campaignId) &&
      inRange(post.postedAt, filters),
  );
}
function currentPayments(filters: Filters) {
  if (["empty", "first"].includes(fixture.mode)) return [];
  return payments.filter(
    (payment) =>
      (!filters.campaignId || payment.campaignId === filters.campaignId) &&
      inRange(payment.at, filters),
  );
}
function totals(filters: Filters) {
  const selectedPosts = currentPosts(filters);
  const selectedPayments = currentPayments(filters);
  const metrics = zeroMetrics();
  for (const post of selectedPosts)
    for (const key of Object.keys(metrics) as (keyof Metrics)[])
      metrics[key] = (metrics[key] ?? 0) + (post.metrics[key] ?? 0);
  const baseAmount = selectedPayments.reduce((total, payment) => total + payment.baseAmount, 0);
  const cpmAmount = selectedPayments.reduce((total, payment) => total + payment.cpmAmount, 0);
  const missing = fixture.mode === "partial";
  return {
    metrics,
    postCount: selectedPosts.length,
    creatorCount: new Set(selectedPosts.map((post) => post.creator.id)).size,
    spentAmount: missing ? null : baseAmount + cpmAmount,
    baseAmount: missing ? null : baseAmount,
    cpmAmount: missing ? null : cpmAmount,
    paidPostCount: selectedPayments.length,
  };
}
function overview(filters: Filters): CompanyAnalyticsOverview {
  const options =
    fixture.mode === "empty" ? [] : fixture.mode === "first" ? campaigns.slice(0, 1) : campaigns;
  const selectedCampaigns = options.filter(
    (campaign) => !filters.campaignId || campaign.id === filters.campaignId,
  );
  const selectedPosts = currentPosts(filters);
  const empty = selectedPosts.length === 0;
  return {
    ...totals(filters),
    currency: "usd",
    budgetAmount:
      fixture.mode === "missing-budget"
        ? null
        : selectedCampaigns.reduce((total, campaign) => total + campaign.budgetAmount, 0),
    updatedAt: empty ? null : now - 7_200_000,
    trackingStopped: empty,
    trackingEndsAt: empty ? null : now + 20 * ANALYTICS_DAY,
    missingMetricPosts: 0,
    isPartial: fixture.mode === "partial",
    creators: selectedPosts.map((post) => ({
      id: post.creator.id!,
      name: post.creator.name,
    })),
    campaigns: selectedCampaigns.map((campaign) => ({
      ...campaign,
      budgetAmount:
        fixture.mode === "missing-budget" && campaign.id === "campaign1"
          ? null
          : campaign.budgetAmount,
      ...totals({ ...filters, campaignId: campaign.id }),
    })),
    campaignOptions: options.map(({ id, title }) => ({ id, title })),
  };
}
function listPosts(filters: CompanyAnalyticsPostFilters) {
  const rows = currentPosts(filters).filter(
    (post) =>
      (!filters.creatorId || post.creator.id === filters.creatorId) &&
      (!filters.search ||
        `${post.title} ${post.creator.name} ${post.campaign.title}`
          .toLocaleLowerCase()
          .includes(filters.search)),
  );
  function value(post: CompanyAnalyticsPostRow) {
    switch (filters.sort) {
      case "assignment":
        return post.title;
      case "creator":
        return post.creator.name;
      case "campaign":
        return post.campaign.title;
      case "views":
        return post.metrics.views ?? -1;
      case "spent":
        return post.spentAmount ?? -1;
      default:
        return post.postedAt ?? -1;
    }
  }
  rows.sort((a, b) => {
    const x = value(a),
      y = value(b);
    return (
      (typeof x === "string" && typeof y === "string"
        ? x.localeCompare(y)
        : Number(x) - Number(y)) * (filters.direction === "asc" ? 1 : -1)
    );
  });
  const offset = Number(filters.paginationOpts.cursor ?? 0);
  const next = offset + filters.paginationOpts.numItems;
  return {
    page: rows.slice(offset, next),
    totalCount: rows.length,
    isDone: next >= rows.length,
    continueCursor: String(next),
    isPartial: fixture.mode === "partial",
  };
}

/** Company service responses only; existing campaign detail doubles cover shared dialogs. */
export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
  );
  const name = getFunctionName(reference);
  const companyQuery = name.startsWith("companyAnalytics:");
  const campaignResponse = useCampaignQuery(reference, companyQuery ? "skip" : args);
  if (!companyQuery) return campaignResponse;
  if (args === "skip") return undefined;
  if (
    !queries.some(
      (query) => query.name === name && JSON.stringify(query.args) === JSON.stringify(args),
    )
  )
    queries.push({ name, args });
  if (fixture.mode === "query-error")
    throw new ConvexError({
      code: "upstream_failure",
      reason: "Private company service detail",
    });
  if (fixture.mode === "loading") return undefined;
  const filters = args as Filters & {
    from: number;
    to: number;
    postedFrom?: number | null;
  };
  if (name === "companyAnalytics:overview") return overview(filters);
  if (name === "companyAnalytics:listPosts") return listPosts(args as CompanyAnalyticsPostFilters);
  if (name === "companyAnalytics:spendHistory")
    return {
      currency: "usd",
      isPartial: false,
      points: Array.from(
        {
          length: Math.ceil((filters.to - filters.from) / (7 * ANALYTICS_DAY)),
        },
        (_, index) => {
          const from = filters.from + index * 7 * ANALYTICS_DAY;
          return {
            at: from,
            spentAmount: totals({
              ...filters,
              from,
              to: Math.min(from + 7 * ANALYTICS_DAY, filters.to),
            }).spentAmount,
          };
        },
      ),
    };
  if (name === "companyAnalytics:performanceHistory") {
    const metrics = totals({ ...filters, from: filters.postedFrom }).metrics;
    const days = Math.ceil((filters.to - filters.from) / ANALYTICS_DAY);
    return {
      isPartial: false,
      updatedAt: overview(filters).updatedAt,
      points: Array.from({ length: days }, (_, index) => ({
        at: filters.from + index * ANALYTICS_DAY,
        metrics: Object.fromEntries(
          Object.entries(metrics).map(([metric, total]) => [
            metric,
            Math.round(((total ?? 0) * (index + 1)) / days),
          ]),
        ),
      })),
    };
  }
  throw new Error(`Unexpected company analytics query: ${name}`);
}
