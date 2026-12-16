import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { postMetricsEnd } from "../lib/metricCollection";
import {
  addMetrics,
  addMoney,
  metricUpdatedAt,
  moneyByPost,
  payoutMoney,
  readCursor,
  readMetrics,
  safeAdd,
  toPostRow,
  unknownMetrics,
  unknownMoney,
  zeroMetrics,
  zeroMoney,
} from "./campaignAnalytics";
import { metricNames } from "./campaignAnalyticsValidators";
import {
  analyticsPeriod,
  COMPANY_ANALYTICS_ASSIGNMENT_LIMIT,
  companyAnalyticsScope,
  companyCampaignJoins,
  companyPayments,
  currentCompanyPosts,
} from "./companyAnalyticsData";
import type {
  CompanyAnalyticsCampaign,
  CompanyAnalyticsOverview,
  CompanyAnalyticsPostFilters,
  CompanyAnalyticsPostPage,
  CompanyAnalyticsPostRow,
  CompanyAnalyticsScope,
} from "./companyAnalyticsValidators";

function campaignBudget(campaign: Doc<"campaigns">) {
  return Number.isSafeInteger(campaign.budgetCents) && campaign.budgetCents >= 0
    ? campaign.budgetCents
    : null;
}

export async function getCompanyAnalyticsOverview(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: CompanyAnalyticsScope,
): Promise<CompanyAnalyticsOverview> {
  const scope = await companyAnalyticsScope(ctx, companyId, args.campaignId);
  const period = analyticsPeriod(args);
  const [current, paid, assignments] = await Promise.all([
    currentCompanyPosts(ctx, scope, period),
    companyPayments(ctx, companyId, args.campaignId, period),
    args.campaignId
      ? ctx.db
          .query("assignments")
          .withIndex("by_campaignId", (q) => q.eq("campaignId", args.campaignId!))
          .take(COMPANY_ANALYTICS_ASSIGNMENT_LIMIT + 1)
      : ctx.db
          .query("assignments")
          .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
          .take(COMPANY_ANALYTICS_ASSIGNMENT_LIMIT + 1),
  ]);
  const groups = new Map<Id<"campaigns"> | null, CompanyAnalyticsCampaign>();
  const campaigns = new Map(scope.campaigns.map((campaign) => [campaign._id, campaign]));
  function group(campaign: Doc<"campaigns"> | null) {
    const id = campaign?._id ?? null;
    if (!groups.has(id))
      groups.set(id, {
        id,
        title: campaign?.title ?? "Unavailable campaign",
        budgetAmount: campaign ? campaignBudget(campaign) : null,
        creatorCount: 0,
        postCount: 0,
        metrics: zeroMetrics(),
        ...zeroMoney(),
      });
    return groups.get(id)!;
  }
  let budgetAmount: number | null = scope.scopePartial ? null : 0;
  let invalidBudget = false;
  for (const campaign of scope.scoped) {
    group(campaign);
    const amount = campaignBudget(campaign);
    if (amount === null) invalidBudget = true;
    budgetAmount = budgetAmount === null || amount === null ? null : safeAdd(budgetAmount, amount);
  }
  const scopeIds = new Set(scope.scoped.map((campaign) => campaign._id));
  const creatorIds = new Set<Id<"creators">>();
  const assignedCreators = new Map<Id<"campaigns">, Set<Id<"creators">>>();
  for (const assignment of assignments.slice(0, COMPANY_ANALYTICS_ASSIGNMENT_LIMIT)) {
    if (
      assignment.companyId !== companyId ||
      !scopeIds.has(assignment.campaignId) ||
      assignment.status === "termsPending" ||
      assignment.status === "cancelled"
    )
      continue;
    const set = assignedCreators.get(assignment.campaignId) ?? new Set<Id<"creators">>();
    set.add(assignment.creatorId);
    assignedCreators.set(assignment.campaignId, set);
    creatorIds.add(assignment.creatorId);
  }
  const historicalCampaigns = new Map<Id<"campaigns">, Doc<"campaigns"> | null>();
  const totalMoney = zeroMoney();
  for (const payout of paid.payments) {
    // No assignment/post join is needed to preserve historical gross payments.
    let campaign = campaigns.get(payout.campaignId) ?? historicalCampaigns.get(payout.campaignId);
    if (campaign === undefined) {
      const row = await ctx.db.get("campaigns", payout.campaignId);
      campaign = row?.companyId === companyId ? row : null;
      historicalCampaigns.set(payout.campaignId, campaign);
    }
    const money = await payoutMoney(ctx, payout);
    addMoney(totalMoney, money);
    addMoney(group(campaign), money);
  }
  const joinsForCampaign = companyCampaignJoins(ctx, companyId);
  const metrics = zeroMetrics();
  const creators = new Map<Id<"creators">, string>();
  const times: (number | null)[] = [];
  let trackingEndsAt: number | null = null;
  let missingMetricPosts = 0;
  for (const post of current.posts) {
    const joins = joinsForCampaign(post.campaignId);
    const submission = await ctx.db.get("submissions", post.submissionId);
    const assignment = submission ? await joins.assignment(submission.assignmentId) : null;
    const creator = assignment ? await joins.creatorSummary(assignment.creatorId) : null;
    const end = postMetricsEnd(post);
    if (
      end !== null &&
      post.removedAt === undefined &&
      assignment !== null &&
      assignment.status !== "cancelled"
    )
      trackingEndsAt = Math.max(trackingEndsAt ?? end, end);
    const postMetrics = readMetrics(post);
    addMetrics(metrics, postMetrics);
    const row = group(campaigns.get(post.campaignId)!);
    addMetrics(row.metrics, postMetrics);
    row.postCount++;
    if (creator?.id) creators.set(creator.id, creator.name);
    times.push(metricUpdatedAt(post));
    if (metricNames.some((key) => postMetrics[key] === null)) missingMetricPosts++;
  }
  return {
    currency: "usd",
    budgetAmount,
    ...(paid.isPartial ? unknownMoney() : totalMoney),
    paidPostCount: new Set(paid.payments.map((payout) => payout.postId)).size,
    postCount: current.posts.length,
    creatorCount: creatorIds.size,
    metrics: current.isPartial ? unknownMetrics() : metrics,
    updatedAt:
      current.isPartial || times.length === 0 || times.some((time) => time === null)
        ? null
        : Math.min(...(times as number[])),
    trackingStopped: !current.isPartial && trackingEndsAt === null,
    trackingEndsAt: current.isPartial ? null : trackingEndsAt,
    missingMetricPosts,
    isPartial:
      scope.isPartial ||
      current.isPartial ||
      paid.isPartial ||
      assignments.length > COMPANY_ANALYTICS_ASSIGNMENT_LIMIT ||
      invalidBudget,
    campaigns: [...groups.values()]
      .map((row) => ({
        ...row,
        creatorCount: row.id ? (assignedCreators.get(row.id)?.size ?? 0) : 0,
        ...(paid.isPartial ? unknownMoney() : {}),
        ...(current.isPartial ? { metrics: unknownMetrics() } : {}),
      }))
      .sort((a, b) => a.title.localeCompare(b.title)),
    campaignOptions: scope.campaigns.map((campaign) => ({
      id: campaign._id,
      title: campaign.title,
    })),
    creators: [...creators]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** Filter and sort globally before paging; cursors can never authorize additional records. */
export async function listCompanyAnalyticsPosts(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: CompanyAnalyticsPostFilters,
): Promise<CompanyAnalyticsPostPage> {
  const scope = await companyAnalyticsScope(ctx, companyId, args.campaignId);
  const period = analyticsPeriod(args);
  const [current, paid] = await Promise.all([
    currentCompanyPosts(ctx, scope, period),
    companyPayments(ctx, companyId, args.campaignId, period),
  ]);
  const money = paid.isPartial ? null : await moneyByPost(ctx, paid.payments);
  const joins = companyCampaignJoins(ctx, companyId);
  const campaigns = new Map(scope.scoped.map((campaign) => [campaign._id, campaign]));
  const search = (args.search ?? "").trim().toLocaleLowerCase();
  if (search.length > 200) throw apiError("invalid_state", { reason: "analytics_search_invalid" });
  const rows: CompanyAnalyticsPostRow[] = [];
  for (const post of current.posts) {
    // A capped payment read cannot prove any post's subtotal. A single existence
    // read can still prove that a post has never received a successful transfer.
    const hasTransfers =
      money === null
        ? await ctx.db
            .query("payouts")
            .withIndex("by_postId_and_paymentStatus", (q) =>
              q.eq("postId", post._id).eq("paymentStatus", "transferred"),
            )
            .first()
        : null;
    const rowMoney =
      money === null ? (hasTransfers ? unknownMoney() : zeroMoney()) : money.get(post._id);
    const campaign = campaigns.get(post.campaignId)!;
    const row = {
      ...(await toPostRow(ctx, post, joins(post.campaignId), rowMoney)),
      campaign: { id: campaign._id, title: campaign.title },
    };
    if (args.creatorId && row.creator.id !== args.creatorId) continue;
    const haystack = [row.title, row.creator.name, row.creator.handle ?? "", row.campaign.title]
      .join(" ")
      .toLocaleLowerCase();
    if (search && !haystack.includes(search)) continue;
    rows.push(row);
  }
  const sort = args.sort ?? "views";
  const direction = args.direction ?? "desc";
  function sortValue(row: CompanyAnalyticsPostRow): number | string | null {
    switch (sort) {
      case "assignment":
        return row.title;
      case "creator":
        return row.creator.name;
      case "campaign":
        return row.campaign.title;
      case "postedAt":
        return row.postedAt;
      case "views":
        return row.metrics.views;
      case "spent":
        return row.spentAmount;
    }
  }
  rows.sort((a, b) => {
    const left = sortValue(a);
    const right = sortValue(b);
    if (left === null || right === null)
      return left === right ? a.id.localeCompare(b.id) : left === null ? 1 : -1;
    const order =
      typeof left === "string" && typeof right === "string"
        ? left.localeCompare(right)
        : Number(left) - Number(right);
    return (direction === "asc" ? order : -order) || a.id.localeCompare(b.id);
  });
  const cursorScope = JSON.stringify([
    "company",
    companyId,
    args.campaignId ?? null,
    period.from,
    period.to,
    search,
    args.creatorId ?? null,
    sort,
    direction,
  ]);
  const remaining =
    readCursor(args.paginationOpts.cursor, cursorScope) ?? rows.map((row) => row.id);
  const requested = args.paginationOpts.numItems;
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > 100)
    throw apiError("invalid_state", { reason: "analytics_page_size_invalid" });
  const byId = new Map<string, CompanyAnalyticsPostRow>(rows.map((row) => [row.id, row]));
  const available = remaining.filter((id) => byId.has(id));
  const end = readCursor(args.paginationOpts.endCursor ?? null, cursorScope);
  let pageIds: string[];
  let nextIds: string[];
  if (end === null) {
    pageIds = available.slice(0, requested);
    nextIds = available.slice(requested);
  } else {
    const boundary = remaining.length - end.length;
    if (boundary < 0 || end.some((id, index) => remaining[boundary + index] !== id))
      throw apiError("invalid_state", { reason: "analytics_cursor_invalid" });
    pageIds = remaining.slice(0, boundary).filter((id) => byId.has(id));
    nextIds = end.filter((id) => byId.has(id));
  }
  return {
    page: pageIds.map((id) => byId.get(id)!),
    isDone: nextIds.length === 0,
    continueCursor: JSON.stringify({ scope: cursorScope, remaining: nextIds }),
    totalCount: rows.length,
    isPartial: scope.isPartial || current.isPartial || paid.isPartial,
  };
}
