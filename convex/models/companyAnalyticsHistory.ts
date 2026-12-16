import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { safeAdd, unknownMetrics, zeroMetrics } from "./campaignAnalytics";
import {
  analyticsHistoryWindow,
  dailyRecordedTotals,
  observationsForPost,
  requireAnalyticsRange,
  SNAPSHOT_LIMIT,
  weekStart,
  type HistoryBudget,
} from "./campaignAnalyticsHistory";
import {
  metricNames,
  type MetricPoint,
  type PerformanceHistory,
  type SpendHistory,
} from "./campaignAnalyticsValidators";
import {
  analyticsPeriod,
  companyAnalyticsScope,
  companyCampaignJoins,
  companyPayments,
  currentCompanyPosts,
} from "./companyAnalyticsData";
import type { CompanyAnalyticsRange, CompanyPerformanceRange } from "./companyAnalyticsValidators";

const DAY = 86_400_000;

export async function getCompanySpendHistory(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: CompanyAnalyticsRange,
): Promise<SpendHistory> {
  await companyAnalyticsScope(ctx, companyId, args.campaignId);
  requireAnalyticsRange(args);
  const paid = await companyPayments(ctx, companyId, args.campaignId, analyticsPeriod(args));
  const weeks = new Map<number, number>();
  for (let at = weekStart(args.from); at < args.to; at += 7 * DAY) weeks.set(at, 0);
  for (const payout of paid.payments) {
    const at = weekStart(payout.transferredAt!);
    weeks.set(at, safeAdd(weeks.get(at) ?? 0, payout.amount));
  }
  return {
    currency: "usd",
    points: [...weeks].map(([at, spentAmount]) => ({
      at,
      spentAmount: paid.isPartial ? null : spentAmount,
    })),
    isPartial: paid.isPartial,
  };
}

export async function getCompanyPerformanceHistory(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: CompanyPerformanceRange,
): Promise<PerformanceHistory> {
  const scope = await companyAnalyticsScope(ctx, companyId, args.campaignId);
  requireAnalyticsRange(args);
  // postedFrom is the page's Period filter; from/to are the independently chosen chart window.
  const current = await currentCompanyPosts(
    ctx,
    scope,
    analyticsPeriod({ from: args.postedFrom, to: args.to }),
  );
  const budget: HistoryBudget = { remaining: SNAPSHOT_LIMIT, isPartial: current.isPartial };
  const points: MetricPoint[] = [];
  for (let at = args.from; at < args.to; at += DAY)
    points.push({ at, metrics: current.isPartial ? unknownMetrics() : zeroMetrics() });
  const times: (number | null)[] = [];
  const campaigns = new Map(scope.scoped.map((campaign) => [campaign._id, campaign]));
  const joins = companyCampaignJoins(ctx, companyId);
  for (const post of current.posts) {
    const submission = await ctx.db.get("submissions", post.submissionId);
    const assignment = submission
      ? await joins(post.campaignId).assignment(submission.assignmentId)
      : null;
    const { observations, viewsCompleteBefore } = await observationsForPost(
      ctx,
      post._id,
      args,
      budget,
      analyticsHistoryWindow(post, assignment, campaigns.get(post.campaignId)!),
    );
    const daily = dailyRecordedTotals(observations, args, viewsCompleteBefore);
    times.push(observations.at(-1)?.at ?? null);
    for (const [index, point] of daily.entries())
      for (const key of metricNames) {
        const value =
          post.postedAt !== undefined && point.at + DAY <= post.postedAt ? 0 : point.metrics[key];
        const previous = points[index].metrics[key];
        const sum = previous === null || value === null ? null : previous + value;
        points[index].metrics[key] = sum !== null && !Number.isSafeInteger(sum) ? null : sum;
      }
  }
  return {
    points,
    updatedAt:
      current.isPartial || times.length === 0 || times.some((at) => at === null)
        ? null
        : Math.min(...(times as number[])),
    isPartial: budget.isPartial || scope.isPartial,
  };
}
