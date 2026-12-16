import { useState, useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "@convex/_generated/dataModel";
import type {
  Overview,
  PostRow,
  PostDetail,
  MetricPoint,
} from "@convex/models/campaignAnalyticsValidators";
import { sampleAnalytics } from "@/features/campaigns/analytics/sample-data";
import {
  groupOpportunities,
  summarizePosts,
  ANALYTICS_DAY,
} from "@/features/campaigns/analytics/data";

const campaign: Doc<"campaigns"> = {
  _id: "campaign1" as Id<"campaigns">,
  _creationTime: Date.parse("2026-09-01T00:00:00Z"),
  companyId: "company1" as Id<"companies">,
  createdBy: "member1" as Id<"companyUsers">,
  title: "Opus 5.5",
  description: "A creator campaign showcasing Opus 5.5.",
  status: "open",
  budgetCents: 2_500_000,
};
const fixtureNow = Date.now();
const initialMode = new URLSearchParams(location.search).get("scenario") ?? "company";
let observedAt: number | null = null;
let closedAt: number | null = null;
let version = 0;
const listeners = new Set<() => void>();
function notify() {
  version++;
  listeners.forEach((listener) => listener());
}
function useFixture() {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
  );
}
export const fixture = {
  mode: initialMode,
  queries: [] as { name: string; args: unknown }[],
  operations: [] as { name: string; args: unknown }[],
  ready() {
    this.setMode("company");
  },
  setMode(mode: string) {
    this.mode = mode;
    closedAt = mode === "tracking-closed" || mode === "closed-empty" ? Date.now() : null;
    notify();
  },
  recordObservation(at: number) {
    observedAt = at;
    viewIncrease += 1_000;
    notify();
  },
  incrementViews() {
    viewIncrease += 1_000;
    notify();
  },
};
let viewIncrease = 0;
const zeroMetrics = { views: 0, likes: 0, comments: 0, reposts: 0, quotes: 0 };
const missingMetrics = {
  views: null,
  likes: null,
  comments: null,
  reposts: null,
  quotes: null,
};

function currentCampaign(): Doc<"campaigns"> {
  if (fixture.mode === "tracking-closed-no-date") return { ...campaign, status: "closed" };
  if (fixture.mode === "tracking-closed" || fixture.mode === "closed-empty") {
    return { ...campaign, status: "closed", closedAt: closedAt ?? fixtureNow };
  }
  return { ...campaign, status: fixture.mode === "tracking-paused" ? "paused" : "open" };
}

type Submission = FunctionReturnType<typeof api.submissions.get>;

/** Saved draft records deliberately differ from the live post's caption. */
function submissionRounds(): Submission[] {
  const postId = "sample-priya-debugging";
  const count = fixture.mode === "submission-pagination" ? 10 : 2;
  return Array.from({ length: count }, (_, index): Submission => {
    const round = index + 1;
    const isPost = round === 2;
    const base = {
      _id: (isPost ? `submission-${postId}` : `submission-round-${round}`) as Id<"submissions">,
      _creationTime: fixtureNow - (count - index) * ANALYTICS_DAY,
      assignmentId: `assignment-${postId}` as Id<"assignments">,
      deliverableId: `deliverable-${postId}` as Id<"deliverables">,
      draftDescription: isPost
        ? "Real bug from my side project."
        : `Creator note for round ${round}.`,
      caption: isPost
        ? "Saved approved caption, not the live post caption."
        : `Saved caption for round ${round}.`,
      mediaId:
        fixture.mode === "submission-media" && isPost
          ? ("round2-video" as Id<"mediaUploads">)
          : undefined,
      usesAiReview: false,
      closedWithoutReview: false,
    };
    return isPost
      ? {
          ...base,
          status: "approved",
          reviewedAt: base._creationTime + 3600_000,
          reviewerType: "companyUser",
          reviewedBy: "reviewer1" as Id<"companyUsers">,
          reviewNote: "Perfect. Post whenever you’re ready.",
        }
      : {
          ...base,
          status: "changesRequested",
          reviewedAt: base._creationTime + 3600_000,
          reviewerType: "companyUser",
          reviewedBy: "reviewer1" as Id<"companyUsers">,
          reviewNote: `Company feedback for round ${round}.`,
        };
  }).reverse();
}

/** Synthetic pagination IDs retain their source so detail reads resolve the same record. */
function postSources() {
  return fixture.mode === "pagination"
    ? Array.from({ length: 23 }, (_, index) => ({
        source: sampleAnalytics.posts[index % sampleAnalytics.posts.length],
        id: `post${index}`,
        title: `Assignment ${String(index + 1).padStart(2, "0")}`,
      }))
    : sampleAnalytics.posts.map((source) => ({
        source:
          fixture.mode === "history-baseline"
            ? {
                ...source,
                postedAt: source.postedAt - 42 * ANALYTICS_DAY,
                history: [
                  {
                    at: source.postedAt - 42 * ANALYTICS_DAY,
                    metrics: { views: 1, likes: 0, comments: 0, reposts: 0, quotes: 0 },
                  },
                  ...source.history,
                ],
              }
            : source,
        id: source.id,
        title: source.title,
      }));
}

function incompleteCampaignPayments() {
  return ["partial-spend", "partial-campaign-payments", "partial-detail-payments"].includes(
    fixture.mode,
  );
}

function postRows(): PostRow[] {
  if (fixture.mode === "empty" || fixture.mode === "closed-empty") return [];
  return postSources().map(({ source: post, id, title }): PostRow => ({
    ...post,
    id: id as Id<"posts">,
    title,
    xPostId: `190000000000${post.id.slice(-1)}`,
    assignmentId: `assignment-${post.id}` as Id<"assignments">,
    deliverableId: `deliverable-${post.id}` as Id<"deliverables">,
    submissionId: `submission-${post.id}` as Id<"submissions">,
    // The sample rows carry no media; tiles show their own placeholder.
    mediaId: null,
    creator: {
      ...post.creator,
      id: post.creator.id as Id<"creators">,
      profilePictureMediaId: null,
    },
    opportunity: {
      id: post.opportunity.id as Id<"opportunities">,
      title: post.opportunity.title,
    },
    url: `https://x.com/${post.creator.handle}/status/1900000000001`,
    metrics:
      fixture.mode === "missing"
        ? missingMetrics
        : { ...post.metrics, views: post.metrics.views + viewIncrease },
    spentAmount:
      ["partial-campaign-payments", "partial-detail-payments"].includes(fixture.mode) ||
      (fixture.mode === "partial-spend" && post.id === "sample-priya-debugging")
        ? null
        : fixture.mode === "unpaid" ||
            (fixture.mode === "partial-spend" && post.id === "sample-linda-launch")
          ? 0
          : post.baseAmount + post.cpmAmount,
    updatedAt: observedAt ?? post.history.at(-1)?.at ?? null,
  }));
}
function overview(): Overview {
  const empty = fixture.mode === "empty" || fixture.mode === "closed-empty";
  const totals = summarizePosts(empty ? [] : sampleAnalytics.posts);
  const opportunities: Overview["opportunities"] = groupOpportunities(
    empty ? [] : sampleAnalytics.posts,
    empty ? [] : sampleAnalytics.opportunities,
  ).map((row) => ({ ...row, id: row.id as Id<"opportunities"> }));
  // This successful transfer belongs to a removed post with an unavailable parent.
  if (!empty)
    opportunities.push({
      id: null,
      title: "Unavailable opportunity",
      creatorCount: 0,
      postCount: 0,
      metrics: zeroMetrics,
      spentAmount: 20_000,
      baseAmount: 20_000,
      cpmAmount: 0,
    });
  const unpaid = empty || fixture.mode === "unpaid";
  const unknownMoney = { spentAmount: null, baseAmount: null, cpmAmount: null };
  const zeroMoney = { spentAmount: 0, baseAmount: 0, cpmAmount: 0 };
  return {
    ...totals,
    currency: "usd",
    budgetAmount: campaign.budgetCents!,
    // Deliberately includes a historical transfer absent from current post rows.
    spentAmount: unpaid ? 0 : totals.spentAmount + 20_000,
    baseAmount: unpaid ? 0 : totals.baseAmount + 20_000,
    cpmAmount: unpaid ? 0 : totals.cpmAmount,
    ...(incompleteCampaignPayments() ? unknownMoney : {}),
    metrics:
      fixture.mode === "missing"
        ? missingMetrics
        : {
            ...totals.metrics,
            views: totals.metrics.views + viewIncrease * postRows().length,
          },
    paidPostCount: unpaid ? 0 : 4,
    postCount: postRows().length,
    updatedAt: fixture.mode === "missing" || empty ? null : (observedAt ?? fixtureNow - 7_200_000),
    trackingStopped: empty,
    trackingEndsAt: empty ? null : trackingEnd(),
    missingMetricPosts: fixture.mode === "missing" ? 3 : 0,
    isPartial: fixture.mode === "partial" || incompleteCampaignPayments(),
    opportunities: opportunities.map((row) => ({
      ...row,
      ...(incompleteCampaignPayments() ? unknownMoney : unpaid ? zeroMoney : {}),
    })),
    creators: empty
      ? []
      : sampleAnalytics.posts.map((post) => ({
          id: post.creator.id as Id<"creators">,
          name: post.creator.name,
        })),
  };
}

/** Fixture posts are newly verified unless the scenario explicitly expires their windows. */
function trackingEnd() {
  return fixture.mode === "tracking-expired"
    ? fixtureNow - ANALYTICS_DAY
    : fixtureNow + 32 * ANALYTICS_DAY;
}
function history(from: number, to: number): MetricPoint[] {
  const days = Math.ceil((to - from) / ANALYTICS_DAY);
  const totals = overview().metrics;
  return Array.from({ length: days }, (_, index) => ({
    at: from + index * ANALYTICS_DAY,
    metrics:
      fixture.mode === "missing" || (fixture.mode === "gaps" && index === 20)
        ? missingMetrics
        : fixture.mode === "empty"
          ? zeroMetrics
          : (Object.fromEntries(
              Object.entries(totals).map(([metric, total]) => [
                metric,
                total === null ? null : Math.round(total * Math.min(index / (days - 8), 1)),
              ]),
            ) as MetricPoint["metrics"]),
  }));
}
export function useConvexAuth() {
  useFixture();
  return {
    isAuthenticated: !["auth", "signed-out"].includes(fixture.mode),
    isLoading: fixture.mode === "auth",
  };
}
/** Service responses only; no real deployment, provider, or mutation is contacted. */
export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  useFixture();
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (name === "users:me") {
    if (fixture.mode === "unsynced") return { synced: false };
    return {
      synced: true,
      userId: "viewer",
      email: "company@example.com",
      firstName: "Dana",
      lastName: "Okafor",
      profilePictureMediaId: undefined,
      role: fixture.mode === "creator" ? "creator" : "company",
      orgId: "org",
      companyRole: "admin",
    };
  }
  if (
    !fixture.queries.some(
      (query) => query.name === name && JSON.stringify(query.args) === JSON.stringify(args),
    )
  )
    fixture.queries.push({ name, args });
  if (name === "campaigns:get") {
    if (fixture.mode === "not-found")
      throw new ConvexError({ code: "not_found", reason: "campaign" });
    if (fixture.mode === "query-error")
      throw new ConvexError({
        code: "upstream_failure",
        reason: "Private service detail",
      });
    return fixture.mode === "loading" ? undefined : currentCampaign();
  }
  if (name === "campaignAnalytics:overview")
    return fixture.mode === "analytics-loading" ? undefined : overview();
  const params = args as {
    from: number;
    to: number;
    postId: string;
    search?: string;
    creatorId?: string;
    sort: string;
    direction: string;
    paginationOpts: { cursor: string | null; numItems: number };
    assignmentId?: string;
    opportunityId?: string;
    submissionId?: string;
    deliverableId?: string;
  };
  if (name === "campaignAnalytics:spendHistory")
    return {
      currency: "usd",
      isPartial: fixture.mode === "partial-spend-history",
      points: Array.from(
        { length: Math.ceil((params.to - params.from) / (7 * ANALYTICS_DAY)) },
        (_, index) => ({
          at: params.from + index * 7 * ANALYTICS_DAY,
          spentAmount:
            fixture.mode === "partial-spend-history"
              ? null
              : fixture.mode === "empty" || fixture.mode === "unpaid"
                ? 0
                : (index + 1) * 10_000,
        }),
      ),
    };
  if (name === "campaignAnalytics:performanceHistory")
    return {
      points: history(params.from, params.to),
      isPartial: false,
      updatedAt: overview().updatedAt,
    };
  if (name === "campaignAnalytics:listPosts") {
    if ((params.search ?? "").trim().toLocaleLowerCase().length > 200)
      throw new ConvexError({ code: "invalid_state", reason: "analytics_search_invalid" });
    let posts = postRows().filter(
      (post) =>
        (!params.creatorId || post.creator.id === params.creatorId) &&
        (!params.search ||
          `${post.title} ${post.creator.name}`.toLowerCase().includes(params.search.toLowerCase())),
    );
    function value(post: PostRow) {
      switch (params.sort) {
        case "assignment":
          return post.title;
        case "creator":
          return post.creator.name;
        case "opportunity":
          return post.opportunity.title;
        case "views":
          return post.metrics.views ?? -1;
        case "spent":
          return post.spentAmount;
        default:
          return post.postedAt ?? -1;
      }
    }
    posts = posts.sort((a, b) => {
      const x = value(a),
        y = value(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (
        (typeof x === "string" && typeof y === "string"
          ? x.localeCompare(y)
          : Number(x) - Number(y)) * (params.direction === "asc" ? 1 : -1)
      );
    });
    const offset = Number(params.paginationOpts.cursor ?? 0),
      next = offset + params.paginationOpts.numItems;
    return {
      page: posts.slice(offset, next),
      totalCount: posts.length,
      isDone: next >= posts.length,
      continueCursor: String(next),
      isPartial: incompleteCampaignPayments(),
    };
  }
  if (name === "campaignAnalytics:getPost") {
    if (fixture.mode === "detail-loading") return undefined;
    if (fixture.mode === "detail-error") throw new ConvexError({ code: "not_found" });
    const post = postRows().find((item) => item.id === params.postId)!;
    const original = postSources().find((item) => item.id === post.id)!.source;
    const baseline = original.history.filter((point) => point.at < params.from).at(-1);
    const incompletePayments = fixture.mode === "partial-detail-payments";
    return {
      ...post,
      spentAmount: incompletePayments
        ? null
        : (post.spentAmount ?? original.baseAmount + original.cpmAmount),
      baseAmount: incompletePayments ? null : post.spentAmount === 0 ? 0 : original.baseAmount,
      cpmAmount: incompletePayments ? null : post.spentAmount === 0 ? 0 : original.cpmAmount,
      caption: original.caption,
      mediaId: fixture.mode === "media" ? ("video1" as Id<"mediaUploads">) : null,
      fixedFeeAmount: original.baseAmount,
      cpmRateAmount: original.cpmRateAmount,
      paymentCapAmount: original.paymentCapAmount,
      trackingStartedAt: trackingEnd() - 32 * ANALYTICS_DAY,
      trackingEndsAt: trackingEnd(),
      trackingStopped: fixture.mode === "tracking-post-removed",
      canOpenDispute: true,
      canViewAssignment: true,
      history: original.history
        .map((point, index) => ({
          ...point,
          metrics:
            fixture.mode === "missing" || fixture.mode === "partial-detail-history"
              ? missingMetrics
              : {
                  ...point.metrics,
                  views:
                    point.metrics.views +
                    (index === original.history.length - 1 ? viewIncrease : 0),
                },
        }))
        .filter(
          (point) => (point.at >= params.from && point.at < params.to) || point.at === baseline?.at,
        ),
      isPartial: incompletePayments || fixture.mode === "partial-detail-history",
    } satisfies PostDetail;
  }
  if (name === "submissions:get") {
    if (fixture.mode === "submission-loading") return undefined;
    if (fixture.mode === "submission-error") throw new ConvexError({ code: "not_found" });
    const source = submissionRounds().find((round) => round._id === params.submissionId);
    if (!source) throw new ConvexError({ code: "not_found" });
    return fixture.mode === "submission-mismatched"
      ? { ...source, deliverableId: "another-deliverable" }
      : source;
  }
  if (name === "assignments:get")
    return {
      _id: params.assignmentId,
      opportunityId: "opportunity1",
      _creationTime: Date.parse("2026-09-01"),
      fixedFeeCents: 10_000,
      cpmRateCents: 200,
      paymentCapCents: 250_000,
    };
  if (name === "opportunities:get")
    return {
      _id: params.opportunityId,
      title: "Opus launch campaign",
      contentRequirements: "Show how Opus helps build a real project.",
      description: "Campaign brief",
    };
  if (name === "deliverables:list")
    return [
      {
        _id: "deliverable-post3",
        title: "Launch video",
        description: "Create a useful product demonstration.",
      },
    ];
  throw new Error(`Unexpected analytics query: ${name}`);
}
/** Paginated history uses the same assignment/deliverable keys as the public query. */
export function usePaginatedQuery(
  reference: FunctionReference<"query">,
  args: { assignmentId: Id<"assignments">; deliverableId: Id<"deliverables"> } | "skip",
  options: { initialNumItems: number },
) {
  useFixture();
  const [limit, setLimit] = useState(options.initialNumItems);
  const name = getFunctionName(reference);
  if (name !== "submissions:list") throw new Error(`Unexpected paginated query: ${name}`);
  if (args === "skip") return { results: [], status: "LoadingFirstPage", loadMore: () => {} };
  const queryArgs = { ...args, paginationOpts: { cursor: null, numItems: limit } };
  if (
    !fixture.queries.some(
      (query) => query.name === name && JSON.stringify(query.args) === JSON.stringify(queryArgs),
    )
  ) {
    fixture.queries.push({ name, args: queryArgs });
  }
  const rounds =
    fixture.mode === "submission-no-history"
      ? []
      : submissionRounds().filter(
          (round) =>
            round.assignmentId === args.assignmentId && round.deliverableId === args.deliverableId,
        );
  return {
    results: rounds.slice(0, limit),
    status: rounds.length > limit ? "CanLoadMore" : "Exhausted",
    loadMore: (count: number) => setLimit((previous) => previous + count),
  };
}

// Convex returns the same function for a reference across renders. Building a
// new one here would restart any effect that depends on it, forever.
const actions = new Map<string, (args: unknown) => Promise<unknown>>();

export function useAction(reference: FunctionReference<"action">) {
  const key = getFunctionName(reference);
  const existing = actions.get(key);
  if (existing) return existing;
  const run = async (args: unknown) => {
    const name = getFunctionName(reference);
    fixture.operations.push({ name, args });
    if (name === "media:requestUpload")
      return {
        uploadId: "upload1",
        url: "http://campaign-analytics.test/mock-upload",
        fields: {},
        expiresAt: Date.now() + 60_000,
      };
    if (name === "media:completeUpload") return { mediaId: "evidence1" };
    if (name === "media:getVideoUrl")
      return { url: "http://campaign-analytics.test/test-video.mp4" };
    throw new Error(`Unexpected external action: ${name}`);
  };
  actions.set(key, run);
  return run;
}
export function useMutation(reference: FunctionReference<"mutation">) {
  return async (args: unknown) => {
    const name = getFunctionName(reference);
    fixture.operations.push({ name, args });
    if (name === "disputes:create") return "dispute1";
    throw new Error(`Unexpected mutation: ${name}`);
  };
}
