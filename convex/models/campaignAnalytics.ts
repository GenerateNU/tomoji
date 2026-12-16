import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { postMetricsEnd } from "../lib/metricCollection";
import { requireCampaign } from "./campaigns";
import {
  metricNames,
  type Metrics,
  type Opportunity,
  type Overview,
  type PostFilters,
  type PostPage,
  type PostRow,
} from "./campaignAnalyticsValidators";

// Shared read budgets keep joins below the transaction limits. Every capped result
// reports isPartial; the client never presents a truncated financial total as exact.
export const ANALYTICS_POST_LIMIT = 200;
export const ANALYTICS_PAYOUT_LIMIT = 1_000;
const OPPORTUNITY_LIMIT = 200;
const ASSIGNMENT_LIMIT = 500;

export function zeroMetrics(): Metrics {
  return { views: 0, likes: 0, comments: 0, reposts: 0, quotes: 0 };
}
export function unknownMetrics(): Metrics {
  return { views: null, likes: null, comments: null, reposts: null, quotes: null };
}
export function readMetrics(post: Doc<"posts">): Metrics {
  const metrics = unknownMetrics();
  for (const key of metricNames) {
    const value = post[key];
    if (value !== undefined && Number.isSafeInteger(value) && value >= 0) metrics[key] = value;
  }
  return metrics;
}
export function addMetrics(total: Metrics, next: Metrics) {
  for (const key of metricNames) {
    const left = total[key];
    const right = next[key];
    total[key] = left === null || right === null ? null : safeAdd(left, right);
  }
}
export function safeAdd(left: number, right: number) {
  const result = left + right;
  if (!Number.isSafeInteger(result))
    throw apiError("invalid_state", { reason: "analytics_total_invalid" });
  return result;
}

/** The parent ownership check always runs before any campaign-scoped index read. */
export async function currentCampaignPosts(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
) {
  await requireCampaign(ctx, campaignId, companyId);
  const rows = await ctx.db
    .query("posts")
    .withIndex("by_campaignId_and_isActive_and_isVerified", (q) =>
      q.eq("campaignId", campaignId).eq("isActive", true).eq("isVerified", true),
    )
    .order("desc")
    .take(ANALYTICS_POST_LIMIT + 1);
  return {
    posts: rows.slice(0, ANALYTICS_POST_LIMIT),
    isPartial: rows.length > ANALYTICS_POST_LIMIT,
  };
}

export type Money = Pick<PostRow, "spentAmount" | "baseAmount" | "cpmAmount">;
export const zeroMoney = (): Money => ({ spentAmount: 0, baseAmount: 0, cpmAmount: 0 });
export const unknownMoney = (): Money => ({ spentAmount: null, baseAmount: null, cpmAmount: null });
export function addMoney(total: Money, next: Money) {
  total.spentAmount =
    total.spentAmount === null || next.spentAmount === null
      ? null
      : safeAdd(total.spentAmount, next.spentAmount);
  total.baseAmount =
    total.baseAmount === null || next.baseAmount === null
      ? null
      : safeAdd(total.baseAmount, next.baseAmount);
  total.cpmAmount =
    total.cpmAmount === null || next.cpmAmount === null
      ? null
      : safeAdd(total.cpmAmount, next.cpmAmount);
}

/** Calculations store increments; cumulative earned amounts would count the same money twice. */
export async function payoutMoney(ctx: QueryCtx, payout: Doc<"payouts">): Promise<Money> {
  const rows = await ctx.db
    .query("earningCalculations")
    .withIndex("by_payoutId", (q) => q.eq("payoutId", payout._id))
    .take(2);
  const row = rows.length === 1 ? rows[0] : null;
  const fixed = row?.newFixedCents;
  const variable = row?.newVariableCents;
  const known =
    row?.status === "recorded" &&
    row.assignmentId === payout.assignmentId &&
    row.postId === payout.postId &&
    row.currency === payout.currency &&
    fixed !== undefined &&
    variable !== undefined &&
    Number.isSafeInteger(fixed) &&
    fixed >= 0 &&
    Number.isSafeInteger(variable) &&
    variable >= 0 &&
    fixed + variable === payout.amount &&
    row.newPayoutCents === payout.amount;
  return {
    spentAmount: payout.amount,
    baseAmount: known ? fixed! : null,
    cpmAmount: known ? variable! : null,
  };
}

/** Gross successful payments, including replaced posts; no payment-attempt sums or fee conversion. */
export async function campaignPayments(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
) {
  const rows = await ctx.db
    .query("payouts")
    .withIndex("by_campaignId_and_paymentStatus_and_transferredAt", (q) =>
      q.eq("campaignId", campaignId).eq("paymentStatus", "transferred"),
    )
    .order("desc")
    .take(ANALYTICS_PAYOUT_LIMIT + 1);
  let isPartial = rows.length > ANALYTICS_PAYOUT_LIMIT;
  const payments: Doc<"payouts">[] = [];
  for (const row of rows.slice(0, ANALYTICS_PAYOUT_LIMIT)) {
    if (
      row.companyId !== companyId ||
      row.currency !== "usd" ||
      !Number.isSafeInteger(row.amount) ||
      row.amount < 0
    ) {
      isPartial = true;
      continue;
    }
    payments.push(row);
  }
  return { payments, isPartial };
}

export function campaignJoins(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
) {
  const assignments = new Map<Id<"assignments">, Promise<Doc<"assignments"> | null>>();
  const opportunities = new Map<Id<"opportunities">, Promise<Doc<"opportunities"> | null>>();
  type CreatorSummary = Omit<PostRow["creator"], "handle"> & { hasCreator: boolean };
  const creatorSummaries = new Map<Id<"creators">, Promise<CreatorSummary>>();
  const creators = new Map<Id<"creators">, Promise<PostRow["creator"]>>();
  function creatorSummary(id: Id<"creators">) {
    if (!creatorSummaries.has(id))
      creatorSummaries.set(
        id,
        (async () => {
          const creator = await ctx.db.get("creators", id);
          const user = creator ? await ctx.db.get("users", creator.userId) : null;
          return {
            id,
            hasCreator: creator !== null,
            name: user
              ? [user.firstName, user.lastName].filter(Boolean).join(" ") || "Creator"
              : "Unavailable creator",
            profilePictureMediaId: user?.profilePictureMediaId ?? null,
          };
        })(),
      );
    return creatorSummaries.get(id)!;
  }
  return {
    creatorSummary,
    assignment(id: Id<"assignments">) {
      if (!assignments.has(id))
        assignments.set(
          id,
          ctx.db
            .get("assignments", id)
            .then((row) =>
              row?.companyId === companyId && row.campaignId === campaignId ? row : null,
            ),
        );
      return assignments.get(id)!;
    },
    opportunity(id: Id<"opportunities">) {
      if (!opportunities.has(id))
        opportunities.set(
          id,
          ctx.db
            .get("opportunities", id)
            .then((row) =>
              row?.companyId === companyId && row.campaignId === campaignId ? row : null,
            ),
        );
      return opportunities.get(id)!;
    },
    creator(id: Id<"creators">) {
      if (!creators.has(id))
        creators.set(
          id,
          (async () => {
            const { hasCreator, ...summary } = await creatorSummary(id);
            const account = hasCreator
              ? await ctx.db
                  .query("xAccounts")
                  .withIndex("by_creatorId", (q) => q.eq("creatorId", id))
                  .unique()
              : null;
            return { ...summary, handle: account?.username ?? null };
          })(),
        );
      return creators.get(id)!;
    },
  };
}
export type CampaignJoins = ReturnType<typeof campaignJoins>;

export async function postIdentity(ctx: QueryCtx, post: Doc<"posts">, joins: CampaignJoins) {
  const submission = await ctx.db.get("submissions", post.submissionId);
  const assignment = submission ? await joins.assignment(submission.assignmentId) : null;
  // Do not expose joined content when a corrupt/mismatched parent crosses company scope.
  const safeSubmission = assignment ? submission : null;
  const deliverable = safeSubmission
    ? await ctx.db.get("deliverables", safeSubmission.deliverableId)
    : null;
  const safeDeliverable =
    deliverable?.opportunityId === assignment?.opportunityId ? deliverable : null;
  const opportunity = assignment ? await joins.opportunity(assignment.opportunityId) : null;
  const creator = assignment
    ? await joins.creator(assignment.creatorId)
    : { id: null, name: "Unavailable creator", handle: null, profilePictureMediaId: null };
  return {
    submission: safeSubmission,
    assignment,
    deliverable: safeDeliverable,
    opportunity,
    creator,
  };
}

export function metricUpdatedAt(post: Doc<"posts">) {
  const times = [post.viewsUpdatedAt, ...Object.values(post.engagementUpdatedAt ?? {})].filter(
    (at): at is number => at !== undefined,
  );
  // Ingestion writes observations and these clocks atomically. This new history
  // table has no legacy backfill, so clockless legacy rows still have unknown freshness.
  return times.length > 0 ? Math.max(...times) : null;
}

export async function toPostRow(
  ctx: QueryCtx,
  post: Doc<"posts">,
  joins: CampaignJoins,
  money: Pick<PostRow, "spentAmount" | "baseAmount" | "cpmAmount"> = zeroMoney(),
): Promise<PostRow> {
  const identity = await postIdentity(ctx, post, joins);
  return {
    id: post._id,
    xPostId: post.xPostId,
    submissionId: post.submissionId,
    mediaId: identity.submission?.mediaId ?? null,
    assignmentId: identity.assignment?._id ?? null,
    deliverableId: identity.deliverable?._id ?? null,
    title: identity.deliverable?.title ?? "Unavailable assignment",
    creator: identity.creator,
    opportunity: {
      id: identity.assignment?.opportunityId ?? null,
      title: identity.opportunity?.title ?? "Unavailable opportunity",
    },
    postedAt: post.postedAt ?? null,
    url: post.url,
    metrics: readMetrics(post),
    ...money,
    updatedAt: metricUpdatedAt(post),
  };
}

export async function postMoney(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
  postId: Id<"posts">,
) {
  const rows = await ctx.db
    .query("payouts")
    .withIndex("by_postId_and_paymentStatus", (q) =>
      q.eq("postId", postId).eq("paymentStatus", "transferred"),
    )
    .take(ANALYTICS_PAYOUT_LIMIT + 1);
  const money = zeroMoney();
  let isPartial = rows.length > ANALYTICS_PAYOUT_LIMIT;
  for (const payout of rows.slice(0, ANALYTICS_PAYOUT_LIMIT)) {
    if (
      payout.companyId !== companyId ||
      payout.campaignId !== campaignId ||
      payout.currency !== "usd" ||
      !Number.isSafeInteger(payout.amount) ||
      payout.amount < 0
    ) {
      isPartial = true;
      continue;
    }
    addMoney(money, await payoutMoney(ctx, payout));
  }
  // A per-post bound is independent of metric history and the campaign payment
  // bound, but an incomplete payment read still cannot prove any money total.
  return { money: isPartial ? unknownMoney() : money, isPartial };
}

export async function moneyByPost(ctx: QueryCtx, payouts: Doc<"payouts">[]) {
  const byPost = new Map<Id<"posts">, Money>();
  for (const payout of payouts) {
    const current = byPost.get(payout.postId) ?? zeroMoney();
    addMoney(current, await payoutMoney(ctx, payout));
    byPost.set(payout.postId, current);
  }
  return byPost;
}

export async function getCampaignAnalyticsOverview(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns">,
): Promise<Overview> {
  const campaign = await requireCampaign(ctx, campaignId, companyId);
  const [current, paid, catalog, assignmentRows] = await Promise.all([
    currentCampaignPosts(ctx, companyId, campaignId),
    campaignPayments(ctx, companyId, campaignId),
    ctx.db
      .query("opportunities")
      .withIndex("by_campaignId_and_status", (q) => q.eq("campaignId", campaignId))
      .take(OPPORTUNITY_LIMIT + 1),
    ctx.db
      .query("assignments")
      .withIndex("by_campaignId", (q) => q.eq("campaignId", campaignId))
      .take(ASSIGNMENT_LIMIT + 1),
  ]);
  const joins = campaignJoins(ctx, companyId, campaignId);
  const groups = new Map<Id<"opportunities"> | null, Opportunity>();
  function group(id: Id<"opportunities"> | null, title: string) {
    let value = groups.get(id);
    if (!value) {
      value = { id, title, creatorCount: 0, postCount: 0, metrics: zeroMetrics(), ...zeroMoney() };
      groups.set(id, value);
    }
    return value;
  }
  for (const opportunity of catalog.slice(0, OPPORTUNITY_LIMIT))
    if (opportunity.companyId === companyId) group(opportunity._id, opportunity.title);
  const assigned = new Map<Id<"opportunities">, Set<Id<"creators">>>();
  const creatorIds = new Set<Id<"creators">>();
  for (const assignment of assignmentRows.slice(0, ASSIGNMENT_LIMIT)) {
    if (
      assignment.companyId !== companyId ||
      assignment.status === "termsPending" ||
      assignment.status === "cancelled"
    )
      continue;
    const set = assigned.get(assignment.opportunityId) ?? new Set<Id<"creators">>();
    set.add(assignment.creatorId);
    assigned.set(assignment.opportunityId, set);
    creatorIds.add(assignment.creatorId);
  }
  const totalMoney = zeroMoney();
  for (const payout of paid.payments) {
    const amount = await payoutMoney(ctx, payout);
    addMoney(totalMoney, amount);
    const assignment = await joins.assignment(payout.assignmentId);
    const opportunity = assignment ? await joins.opportunity(assignment.opportunityId) : null;
    addMoney(
      group(assignment?.opportunityId ?? null, opportunity?.title ?? "Unavailable opportunity"),
      amount,
    );
  }
  const metrics = zeroMetrics();
  const creators = new Map<Id<"creators">, string>();
  const times: (number | null)[] = [];
  let missingMetricPosts = 0;
  let postCount = 0;
  let trackingEndsAt: number | null = null;
  for (const post of current.posts) {
    // Overview needs neither deliverable details nor X handles. At the full
    // caps, payout joins use at most 3,000 index ranges and these joins 1,000,
    // leaving room for the bounded catalog reads and company authorization.
    const submission = await ctx.db.get("submissions", post.submissionId);
    const assignment = submission ? await joins.assignment(submission.assignmentId) : null;
    const parent = assignment ? await joins.opportunity(assignment.opportunityId) : null;
    const creator = assignment ? await joins.creatorSummary(assignment.creatorId) : null;
    const postEnd = postMetricsEnd(post);
    if (
      postEnd !== null &&
      post.removedAt === undefined &&
      assignment !== null &&
      assignment.status !== "cancelled"
    ) {
      trackingEndsAt = Math.max(trackingEndsAt ?? postEnd, postEnd);
    }
    const postMetrics = readMetrics(post);
    addMetrics(metrics, postMetrics);
    const opportunity = group(
      assignment?.opportunityId ?? null,
      parent?.title ?? "Unavailable opportunity",
    );
    addMetrics(opportunity.metrics, postMetrics);
    opportunity.postCount++;
    postCount++;
    if (creator?.id) creators.set(creator.id, creator.name);
    times.push(metricUpdatedAt(post));
    if (metricNames.some((key) => postMetrics[key] === null)) missingMetricPosts++;
  }
  for (const opportunity of groups.values())
    opportunity.creatorCount = opportunity.id ? (assigned.get(opportunity.id)?.size ?? 0) : 0;
  return {
    currency: "usd",
    budgetAmount: campaign.budgetCents,
    ...(!paid.isPartial ? totalMoney : unknownMoney()),
    paidPostCount: new Set(paid.payments.map((payout) => payout.postId)).size,
    postCount,
    creatorCount: creatorIds.size,
    metrics,
    // The client compares the latest post deadline with its ticking clock. A
    // truncated post list cannot establish when the whole campaign stops tracking.
    trackingStopped: !current.isPartial && trackingEndsAt === null,
    trackingEndsAt: current.isPartial ? null : trackingEndsAt,
    // A single fresh post must not make an older campaign-wide snapshot look fresh.
    updatedAt:
      times.length === 0 || times.some((time) => time === null)
        ? null
        : Math.min(...(times as number[])),
    missingMetricPosts,
    isPartial:
      current.isPartial ||
      paid.isPartial ||
      catalog.length > OPPORTUNITY_LIMIT ||
      assignmentRows.length > ASSIGNMENT_LIMIT,
    // A missing payment may belong to any opportunity, including one with no
    // retained payments. Other capped record sets do not invalidate known spend.
    opportunities: [...groups.values()]
      .map((opportunity) => (paid.isPartial ? { ...opportunity, ...unknownMoney() } : opportunity))
      .sort((a, b) => a.title.localeCompare(b.title)),
    creators: [...creators]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** A bounded joined result is sorted/filtered before paging, never in the browser's loaded page. */
export async function listCampaignAnalyticsPosts(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  args: PostFilters,
): Promise<PostPage> {
  const current = await currentCampaignPosts(ctx, companyId, args.campaignId);
  const paid = await campaignPayments(ctx, companyId, args.campaignId);
  const money = paid.isPartial ? null : await moneyByPost(ctx, paid.payments);
  const joins = campaignJoins(ctx, companyId, args.campaignId);
  const search = (args.search ?? "").trim().toLocaleLowerCase();
  if (search.length > 200) throw apiError("invalid_state", { reason: "analytics_search_invalid" });
  const sort = args.sort ?? "views";
  const direction = args.direction ?? "desc";
  const rows: PostRow[] = [];
  for (const post of current.posts) {
    // A campaign cap can omit any post's older transfers. Do not report that
    // subtotal (or its absence) as an exact amount. One indexed existence read
    // still proves a genuinely unpaid post is zero without unbounded fan-out.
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
    const row = await toPostRow(ctx, post, joins, rowMoney);
    if (args.creatorId && row.creator.id !== args.creatorId) continue;
    const haystack = [row.title, row.creator.name, row.creator.handle ?? "", row.opportunity.title]
      .join(" ")
      .toLocaleLowerCase();
    if (search && !haystack.includes(search)) continue;
    rows.push(row);
  }
  const sortValue = (row: PostRow): string | number | null => {
    switch (sort) {
      case "assignment":
        return row.title;
      case "creator":
        return row.creator.name;
      case "opportunity":
        return row.opportunity.title;
      case "postedAt":
        return row.postedAt;
      case "spent":
        return row.spentAmount;
      case "views":
        return row.metrics.views;
    }
  };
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
  const scope = JSON.stringify([
    companyId,
    args.campaignId,
    search,
    args.creatorId ?? null,
    sort,
    direction,
  ]);
  const remaining = readCursor(args.paginationOpts.cursor, scope) ?? rows.map((row) => row.id);
  const requested = args.paginationOpts.numItems;
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > 100)
    throw apiError("invalid_state", { reason: "analytics_page_size_invalid" });
  // Preserve the initial bounded order across pages. Offset cursors skip records
  // when a previous page is removed or live counters reorder the result set.
  // Cursor IDs only intersect already authorized rows; they never drive DB reads.
  const rowById = new Map<string, PostRow>(rows.map((row) => [row.id, row]));
  const available = remaining.filter((id) => rowById.has(id));
  const end = readCursor(args.paginationOpts.endCursor ?? null, scope);
  let pageIds: string[];
  let nextIds: string[];
  if (end === null) {
    pageIds = available.slice(0, requested);
    nextIds = available.slice(requested);
  } else {
    const boundary = remaining.length - end.length;
    if (boundary < 0 || end.some((id, index) => remaining[boundary + index] !== id))
      throw apiError("invalid_state", { reason: "analytics_cursor_invalid" });
    pageIds = remaining.slice(0, boundary).filter((id) => rowById.has(id));
    nextIds = end.filter((id) => rowById.has(id));
  }
  const page = pageIds.map((id) => rowById.get(id)!);
  return {
    page,
    isDone: nextIds.length === 0,
    continueCursor: JSON.stringify({ scope, remaining: nextIds }),
    totalCount: rows.length,
    isPartial: current.isPartial || paid.isPartial,
  };
}

export function readCursor(cursor: string | null, scope: string): string[] | null {
  if (cursor === null) return null;
  if (cursor.length > 32_768)
    throw apiError("invalid_state", { reason: "analytics_cursor_invalid" });
  try {
    const value: unknown = JSON.parse(cursor);
    if (
      typeof value === "object" &&
      value !== null &&
      "scope" in value &&
      value.scope === scope &&
      "remaining" in value &&
      Array.isArray(value.remaining) &&
      value.remaining.length <= ANALYTICS_POST_LIMIT &&
      value.remaining.every((id): id is string => typeof id === "string" && id.length < 128) &&
      new Set(value.remaining).size === value.remaining.length
    )
      return value.remaining;
  } catch {
    /* Invalid JSON shares the same structured cursor error. */
  }
  throw apiError("invalid_state", { reason: "analytics_cursor_invalid" });
}
