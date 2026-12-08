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
export const SNAPSHOT_LIMIT = 6_000;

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
export function weekStart(at: number) {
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
    // Undated or omitted transfers may belong to any week in this range. A
    // partial sum (including zero) cannot establish that week's actual spend.
    points: [...weeks].map(([at, spentAmount]) => ({
      at,
      spentAmount: isPartial ? null : spentAmount,
    })),
    isPartial,
  };
}

type Observation = { at: number; metrics: Partial<Record<(typeof metricNames)[number], number>> };
export type HistoryBudget = { remaining: number; isPartial: boolean };

function withinHistoryBudget<T>(rows: T[], budget: HistoryBudget) {
  const isComplete = rows.length <= budget.remaining;
  if (!isComplete) budget.isPartial = true;
  const firstOmitted = rows[budget.remaining];
  const retained = rows.slice(0, budget.remaining);
  budget.remaining -= retained.length;
  return { rows: retained, isComplete, firstOmitted };
}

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
    legacyViewsStartAt: postMetricsEnd(post) !== null ? post.firstVerifiedAt! : null,
  };
}
type HistoryWindow = ReturnType<typeof analyticsHistoryWindow>;

/** Merge real analytics readings with legacy views evidence; never backfill today's totals. */
export async function observationsForPost(
  ctx: QueryCtx,
  postId: Id<"posts">,
  range: Pick<AnalyticsRange, "from" | "to">,
  budget: HistoryBudget,
  window: HistoryWindow,
) {
  // Collection includes the exact 32-day boundary; range.to remains exclusive.
  const to = Math.min(range.to, window.endsAt === null ? range.to : window.endsAt + 1);
  const baselineEnd = Math.min(range.from, to);
  // The latest baseline alone cannot prove that a views regression recovered.
  // Read its prior evidence within the same budget as the selected range.
  const baseline = withinHistoryBudget(
    await ctx.db
      .query("postMetricSnapshots")
      .withIndex("by_postId_and_observedAt", (q) =>
        q.eq("postId", postId).lt("observedAt", baselineEnd),
      )
      .order("desc")
      .take(budget.remaining + 1),
    budget,
  );
  const legacyFrom = window.legacyViewsStartAt;
  const viewBaseline =
    legacyFrom !== null && baselineEnd > legacyFrom
      ? withinHistoryBudget(
          await ctx.db
            .query("postViewSnapshots")
            .withIndex("by_postId_and_observedAt", (q) =>
              q.eq("postId", postId).gte("observedAt", legacyFrom).lt("observedAt", baselineEnd),
            )
            .order("desc")
            .take(budget.remaining + 1),
          budget,
        )
      : { rows: [], isComplete: true };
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
  for (const row of viewBaseline.rows.reverse()) add(row.observedAt, { views: row.views });
  for (const row of baseline.rows.reverse()) add(row.observedAt, row);
  // Descending baseline reads can omit older highs; ascending in-range reads
  // prove completeness only before their first omitted timestamp. Inspect one
  // sentinel even when the budget is exhausted so the other source cannot hide
  // an earlier views regression or make a complete empty stream look truncated.
  let viewsCompleteBefore = baseline.isComplete && viewBaseline.isComplete ? Infinity : -Infinity;
  if (to > range.from) {
    const result = withinHistoryBudget(
      await ctx.db
        .query("postMetricSnapshots")
        .withIndex("by_postId_and_observedAt", (q) =>
          q.eq("postId", postId).gte("observedAt", range.from).lt("observedAt", to),
        )
        .take(budget.remaining + 1),
      budget,
    );
    for (const row of result.rows) add(row.observedAt, row);
    viewsCompleteBefore = Math.min(
      viewsCompleteBefore,
      result.firstOmitted?.observedAt ?? Infinity,
    );
  }
  const legacyRangeFrom = Math.max(range.from, legacyFrom ?? to);
  if (to > legacyRangeFrom) {
    const result = withinHistoryBudget(
      await ctx.db
        .query("postViewSnapshots")
        .withIndex("by_postId_and_observedAt", (q) =>
          q.eq("postId", postId).gte("observedAt", legacyRangeFrom).lt("observedAt", to),
        )
        .take(budget.remaining + 1),
      budget,
    );
    for (const row of result.rows) {
      // Analytics and earnings evidence normally agree at a timestamp. Prefer the
      // analytics reading if a legacy correction supplied two different values.
      if (map.get(row.observedAt)?.metrics.views === undefined)
        add(row.observedAt, { views: row.views });
    }
    viewsCompleteBefore = Math.min(
      viewsCompleteBefore,
      result.firstOmitted?.observedAt ?? Infinity,
    );
  }
  return {
    observations: [...map.values()].sort((a, b) => a.at - b.at),
    viewsCompleteBefore,
  };
}

/** Keep regressing views unknown until the previously observed total is recovered. */
function applyObservation(
  metrics: Metrics,
  observation: Observation,
  highestViews: number | null,
  viewsCompleteBefore: number,
) {
  for (const key of metricNames) {
    const value = observation.metrics[key];
    if (value === undefined) continue;
    if (key === "views") {
      if (
        observation.at >= viewsCompleteBefore ||
        (highestViews !== null && value < highestViews)
      ) {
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
export function dailyRecordedTotals(
  observations: Observation[],
  range: Pick<AnalyticsRange, "from" | "to">,
  viewsCompleteBefore: number,
): MetricPoint[] {
  const metrics = unknownMetrics();
  let highestViews: number | null = null;
  let index = 0;
  const result: MetricPoint[] = [];
  for (let at = range.from; at < range.to; at += DAY) {
    for (; index < observations.length && observations[index].at < at + DAY; index++)
      highestViews = applyObservation(
        metrics,
        observations[index],
        highestViews,
        viewsCompleteBefore,
      );
    // An omitted reading can change the last known total even when no later
    // retained observation exists to invalidate the carried value.
    if (at + DAY > viewsCompleteBefore) metrics.views = null;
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
    const { observations, viewsCompleteBefore } = await observationsForPost(
      ctx,
      post._id,
      args,
      budget,
      analyticsHistoryWindow(post, assignment, campaign),
    );
    const daily = dailyRecordedTotals(observations, args, viewsCompleteBefore);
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
  const { observations, viewsCompleteBefore } = await observationsForPost(
    ctx,
    post._id,
    range,
    budget,
    window,
  );
  const points: MetricPoint[] = [];
  const baselineMetrics = unknownMetrics();
  let highestViews: number | null = null;
  for (const [index, observation] of observations.entries()) {
    const isBaseline = observation.at < range.from;
    const metrics = isBaseline ? baselineMetrics : unknownMetrics();
    highestViews = applyObservation(metrics, observation, highestViews, viewsCompleteBefore);
    // Earlier readings establish recovery state, not extra points outside the
    // selected range. Keep only the last known cumulative baseline on the chart.
    if (isBaseline && (observations[index + 1]?.at ?? Infinity) < range.from) continue;
    const previous = points.at(-1);
    if (previous && Math.floor(observation.at / DAY) - Math.floor(previous.at / DAY) > 1) {
      points.push({ at: Math.floor(previous.at / DAY) * DAY + DAY, metrics: unknownMetrics() });
    }
    points.push({ at: observation.at, metrics: { ...metrics } });
  }
  return { history: points, isPartial: budget.isPartial };
}
