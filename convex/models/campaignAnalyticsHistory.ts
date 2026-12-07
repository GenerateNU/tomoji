import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { analyticsCollectionEndsAt, postMetricsEnd } from "../lib/metricCollection";
import { requireCampaign } from "./campaigns";
import {
  ANALYTICS_PAYOUT_LIMIT,
  campaignJoins,
  currentCampaignPosts,
  unknownMetrics,
  zeroMetrics,
} from "./campaignAnalytics";
import {
  metricNames,
  type AnalyticsRange,
  type MetricPoint,
  type Metrics,
  type PerformanceHistory,
  type SpendHistory,
} from "./campaignAnalyticsValidators";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const SNAPSHOT_LIMIT = 6_000;
const BASELINE_LIMIT = 8;

export function requireAnalyticsRange({ from, to }: Pick<AnalyticsRange, "from" | "to">) {
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to <= from ||
    to - from > 84 * DAY ||
    from % DAY !== 0 ||
    to % DAY !== 0
  ) {
    throw apiError("invalid_state", { reason: "analytics_range_invalid" });
  }
}

/** UTC Mondays give one consistent chart boundary independent of the viewer's locale. */
function weekStart(at: number) {
  const day = new Date(at).getUTCDay();
  return Math.floor(at / DAY) * DAY - ((day + 6) % 7) * DAY;
}

export async function getCampaignSpendHistory(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: AnalyticsRange,
): Promise<SpendHistory> {
  await requireCampaign(ctx, args.campaignId, companyId);
  requireAnalyticsRange(args);
  const rows = await ctx.db
    .query("payouts")
    .withIndex("by_campaignId_and_paymentStatus_and_transferredAt", (q) =>
      q
        .eq("campaignId", args.campaignId)
        .eq("paymentStatus", "transferred")
        .gte("transferredAt", args.from)
        .lt("transferredAt", args.to),
    )
    .take(ANALYTICS_PAYOUT_LIMIT + 1);
  const weeks = new Map<number, number>();
  for (let at = weekStart(args.from); at < args.to; at += WEEK) weeks.set(at, 0);
  const undated = await ctx.db
    .query("payouts")
    .withIndex("by_campaignId_and_paymentStatus_and_transferredAt", (q) =>
      q
        .eq("campaignId", args.campaignId)
        .eq("paymentStatus", "transferred")
        .eq("transferredAt", undefined),
    )
    .first();
  let isPartial = rows.length > ANALYTICS_PAYOUT_LIMIT || undated !== null;
  for (const payout of rows.slice(0, ANALYTICS_PAYOUT_LIMIT)) {
    if (
      payout.companyId !== companyId ||
      payout.currency !== "usd" ||
      payout.transferredAt === undefined ||
      !Number.isSafeInteger(payout.amount) ||
      payout.amount < 0
    ) {
      isPartial = true;
      continue;
    }
    const at = weekStart(payout.transferredAt);
    const sum = (weeks.get(at) ?? 0) + payout.amount;
    if (!Number.isSafeInteger(sum))
      throw apiError("invalid_state", { reason: "analytics_total_invalid" });
    weeks.set(at, sum);
  }
  return {
    currency: "usd",
    points: [...weeks].map(([at, spentAmount]) => ({ at, spentAmount })),
    isPartial,
  };
}

type Observation = { at: number; metrics: Partial<Record<(typeof metricNames)[number], number>> };
type HistoryBudget = { remaining: number; isPartial: boolean };

/** Financial evidence can continue after analytics stops; only known in-window readings belong here. */
export function analyticsHistoryWindow(
  post: Doc<"posts">,
  assignment: Doc<"assignments"> | null,
  campaign: Doc<"campaigns">,
) {
  return {
    endsAt: analyticsCollectionEndsAt(post, assignment, campaign),
    // A known original verification time bounds financial-only history even
    // after campaign closure. Unknown legacy timing must not invent a window.
    allowLegacyViews: postMetricsEnd(post) !== null,
  };
}
type HistoryWindow = ReturnType<typeof analyticsHistoryWindow>;

/** Merge real analytics readings with legacy views evidence; never backfill today's totals. */
async function observationsForPost(
  ctx: QueryCtx,
  postId: Id<"posts">,
  range: Pick<AnalyticsRange, "from" | "to">,
  budget: HistoryBudget,
  window: HistoryWindow,
) {
  // Collection includes the exact 32-day boundary; range.to remains exclusive.
  const to = Math.min(range.to, window.endsAt === null ? range.to : window.endsAt + 1);
  const baselineEnd = Math.min(range.from, to);
  const baselineRows = await ctx.db
    .query("postMetricSnapshots")
    .withIndex("by_postId_and_observedAt", (q) =>
      q.eq("postId", postId).lt("observedAt", baselineEnd),
    )
    .order("desc")
    .take(BASELINE_LIMIT + 1);
  const viewBaseline = window.allowLegacyViews
    ? await ctx.db
        .query("postViewSnapshots")
        .withIndex("by_postId_and_observedAt", (q) =>
          q.eq("postId", postId).lt("observedAt", baselineEnd),
        )
        .order("desc")
        .first()
    : null;
  const map = new Map<number, Observation>();
  function add(at: number, values: Partial<Record<(typeof metricNames)[number], number>>) {
    const current = map.get(at) ?? { at, metrics: {} };
    for (const key of metricNames) {
      const value = values[key];
      if (value !== undefined && Number.isSafeInteger(value) && value >= 0)
        current.metrics[key] = value;
    }
    map.set(at, current);
  }
  if (viewBaseline) add(viewBaseline.observedAt, { views: viewBaseline.views });
  // More old rows don't imply a missing baseline if the retained readings cover every counter.
  const baselineKnown = new Set<string>();
  for (const row of baselineRows.slice(0, BASELINE_LIMIT).reverse()) {
    add(row.observedAt, row);
    for (const key of metricNames) if (row[key] !== undefined) baselineKnown.add(key);
  }
  if (baselineRows.length > BASELINE_LIMIT && baselineKnown.size < metricNames.length)
    budget.isPartial = true;
  if (to > range.from && budget.remaining > 0) {
    const rows = await ctx.db
      .query("postMetricSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q.eq("postId", postId).gte("observedAt", range.from).lt("observedAt", to),
      )
      .take(budget.remaining + 1);
    if (rows.length > budget.remaining) budget.isPartial = true;
    for (const row of rows.slice(0, budget.remaining)) add(row.observedAt, row);
    budget.remaining -= Math.min(rows.length, budget.remaining);
  } else if (to > range.from) budget.isPartial = true;
  if (window.allowLegacyViews && to > range.from && budget.remaining > 0) {
    const rows = await ctx.db
      .query("postViewSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q.eq("postId", postId).gte("observedAt", range.from).lt("observedAt", to),
      )
      .take(budget.remaining + 1);
    if (rows.length > budget.remaining) budget.isPartial = true;
    for (const row of rows.slice(0, budget.remaining)) {
      // Analytics and earnings evidence normally agree at a timestamp. Prefer the
      // analytics reading if a legacy correction supplied two different values.
      if (map.get(row.observedAt)?.metrics.views === undefined)
        add(row.observedAt, { views: row.views });
    }
    budget.remaining -= Math.min(rows.length, budget.remaining);
  } else if (window.allowLegacyViews && to > range.from) budget.isPartial = true;
  return [...map.values()].sort((a, b) => a.at - b.at);
}

/** Keep regressing views unknown until the previously observed total is recovered. */
function applyObservation(metrics: Metrics, observation: Observation, highestViews: number | null) {
  for (const key of metricNames) {
    const value = observation.metrics[key];
    if (value === undefined) continue;
    if (key === "views") {
      if (highestViews !== null && value < highestViews) {
        metrics.views = null;
        continue;
      }
      highestViews = value;
    }
    metrics[key] = value;
  }
  return highestViews;
}

/** Last recorded cumulative counters at each UTC day's end, never a daily activity delta. */
function dailyRecordedTotals(
  observations: Observation[],
  range: Pick<AnalyticsRange, "from" | "to">,
): MetricPoint[] {
  const metrics = unknownMetrics();
  let highestViews: number | null = null;
  let index = 0;
  const result: MetricPoint[] = [];
  for (let at = range.from; at < range.to; at += DAY) {
    for (; index < observations.length && observations[index].at < at + DAY; index++)
      highestViews = applyObservation(metrics, observations[index], highestViews);
    // A missed collection or an expired window retains the last recorded total.
    // This is not an estimate of activity on X since that observation.
    result.push({ at, metrics: { ...metrics } });
  }
  return result;
}

export async function getCampaignPerformanceHistory(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: AnalyticsRange,
): Promise<PerformanceHistory> {
  const campaign = await requireCampaign(ctx, args.campaignId, companyId);
  const { posts, isPartial } = await currentCampaignPosts(ctx, companyId, args.campaignId);
  requireAnalyticsRange(args);
  const budget: HistoryBudget = { remaining: SNAPSHOT_LIMIT, isPartial };
  const points: MetricPoint[] = [];
  for (let at = args.from; at < args.to; at += DAY) points.push({ at, metrics: zeroMetrics() });
  const updateTimes: (number | null)[] = [];
  const joins = campaignJoins(ctx, companyId, args.campaignId);
  for (const post of posts) {
    const submission = await ctx.db.get("submissions", post.submissionId);
    const assignment = submission ? await joins.assignment(submission.assignmentId) : null;
    const observations = await observationsForPost(
      ctx,
      post._id,
      args,
      budget,
      analyticsHistoryWindow(post, assignment, campaign),
    );
    const daily = dailyRecordedTotals(observations, args);
    updateTimes.push(observations.at(-1)?.at ?? null);
    for (const [index, point] of daily.entries()) {
      for (const key of metricNames) {
        // Before a known publication, that post contributed zero counters. Once
        // published, unknown observations stay unknown rather than becoming zero.
        const value =
          post.postedAt !== undefined && point.at + DAY <= post.postedAt ? 0 : point.metrics[key];
        const prior = points[index].metrics[key];
        const sum = value === null || prior === null ? null : value + prior;
        points[index].metrics[key] = sum !== null && !Number.isSafeInteger(sum) ? null : sum;
      }
    }
  }
  return {
    points,
    updatedAt:
      updateTimes.length === 0 || updateTimes.some((at) => at === null)
        ? null
        : Math.min(...(updateTimes as number[])),
    isPartial: budget.isPartial,
  };
}

/** Cumulative post charts plot actual observed times, including the last known baseline. */
export async function getPostMetricHistory(
  ctx: QueryCtx,
  post: Doc<"posts">,
  range: Pick<AnalyticsRange, "from" | "to">,
  window: HistoryWindow,
) {
  requireAnalyticsRange(range);
  const budget: HistoryBudget = { remaining: SNAPSHOT_LIMIT, isPartial: false };
  const observations = await observationsForPost(ctx, post._id, range, budget, window);
  const points: MetricPoint[] = [];
  let highestViews: number | null = null;
  for (const observation of observations) {
    const previous = points.at(-1);
    if (previous && Math.floor(observation.at / DAY) - Math.floor(previous.at / DAY) > 1) {
      points.push({ at: Math.floor(previous.at / DAY) * DAY + DAY, metrics: unknownMetrics() });
    }
    const metrics = unknownMetrics();
    highestViews = applyObservation(metrics, observation, highestViews);
    points.push({ at: observation.at, metrics });
  }
  return { history: points, isPartial: budget.isPartial };
}
