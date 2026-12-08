import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { requireCampaign } from "./campaigns";
import { ANALYTICS_POST_LIMIT, ANALYTICS_PAYOUT_LIMIT, campaignJoins } from "./campaignAnalytics";
import type { CompanyAnalyticsScope } from "./companyAnalyticsValidators";

// Company-wide limits are shared, never multiplied by the number of campaigns.
export const COMPANY_ANALYTICS_CAMPAIGN_LIMIT = 100;
export const COMPANY_ANALYTICS_ASSIGNMENT_LIMIT = 500;
export type Period = { from: number | null; to: number | null };
export function analyticsPeriod(args: Pick<CompanyAnalyticsScope, "from" | "to">): Period {
  const from = args.from ?? null;
  const to = args.to ?? null;
  if (
    (from !== null && (!Number.isSafeInteger(from) || from < 0)) ||
    (to !== null && (!Number.isSafeInteger(to) || to <= (from ?? 0)))
  )
    throw apiError("invalid_state", { reason: "analytics_range_invalid" });
  return { from, to };
}
export function inAnalyticsPeriod(at: number | undefined, period: Period) {
  if (period.from === null && period.to === null) return true;
  return (
    at !== undefined &&
    Number.isSafeInteger(at) &&
    at >= 0 &&
    (period.from === null || at >= period.from) &&
    (period.to === null || at < period.to)
  );
}

/** Membership is resolved by the route. Selected campaign ownership precedes any indexed read. */
export async function companyAnalyticsScope(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId?: Id<"campaigns">,
) {
  const selected = campaignId ? await requireCampaign(ctx, campaignId, companyId) : null;
  if (selected?.status === "draft") throw apiError("not_found");
  const campaigns: Doc<"campaigns">[] = [];
  let isPartial = false;
  for (const status of ["open", "paused", "closed"] as const) {
    const remaining = COMPANY_ANALYTICS_CAMPAIGN_LIMIT - campaigns.length;
    const rows = await ctx.db
      .query("campaigns")
      .withIndex("by_companyId_and_status", (q) =>
        q.eq("companyId", companyId).eq("status", status),
      )
      .order("desc")
      .take(remaining + 1);
    if (rows.length > remaining) isPartial = true;
    campaigns.push(...rows.slice(0, remaining));
  }
  // A selected campaign remains available even when the catalog is capped.
  if (selected && !campaigns.some((campaign) => campaign._id === selected._id)) {
    if (campaigns.length === COMPANY_ANALYTICS_CAMPAIGN_LIMIT) campaigns.pop();
    campaigns.push(selected);
  }
  campaigns.sort((a, b) => a.title.localeCompare(b.title) || a._id.localeCompare(b._id));
  const scoped = selected ? [selected] : campaigns;
  return { campaigns, scoped, isPartial, scopePartial: !selected && isPartial };
}
export type CompanyScope = Awaited<ReturnType<typeof companyAnalyticsScope>>;

export async function currentCompanyPosts(ctx: QueryCtx, scope: CompanyScope, period: Period) {
  const posts: Doc<"posts">[] = [];
  let retained = 0;
  let isPartial = scope.scopePartial;
  for (const campaign of scope.scoped) {
    const remaining = ANALYTICS_POST_LIMIT - retained;
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_campaignId_and_isActive_and_isVerified", (q) =>
        q.eq("campaignId", campaign._id).eq("isActive", true).eq("isVerified", true),
      )
      .order("desc")
      .take(remaining + 1);
    if (rows.length > remaining) isPartial = true;
    for (const post of rows.slice(0, remaining)) {
      retained++;
      if (inAnalyticsPeriod(post.postedAt, period)) posts.push(post);
      else if (
        post.postedAt === undefined ||
        !Number.isSafeInteger(post.postedAt) ||
        post.postedAt < 0
      )
        isPartial = true;
    }
  }
  return { posts, isPartial };
}

/** Historical ownership is copied onto payouts and survives deleted assignments/posts/campaigns. */
export async function companyPayments(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  campaignId: Id<"campaigns"> | undefined,
  period: Period,
) {
  const rows = campaignId
    ? await ctx.db
        .query("payouts")
        .withIndex("by_campaignId_and_paymentStatus_and_transferredAt", (q) => {
          const scope = q.eq("campaignId", campaignId).eq("paymentStatus", "transferred");
          if (period.to !== null)
            return scope.gte("transferredAt", period.from ?? 0).lt("transferredAt", period.to);
          return period.from !== null ? scope.gte("transferredAt", period.from) : scope;
        })
        .order("desc")
        .take(ANALYTICS_PAYOUT_LIMIT + 1)
    : await ctx.db
        .query("payouts")
        .withIndex("by_companyId_and_paymentStatus_and_transferredAt", (q) => {
          const scope = q.eq("companyId", companyId).eq("paymentStatus", "transferred");
          if (period.to !== null)
            return scope.gte("transferredAt", period.from ?? 0).lt("transferredAt", period.to);
          return period.from !== null ? scope.gte("transferredAt", period.from) : scope;
        })
        .order("desc")
        .take(ANALYTICS_PAYOUT_LIMIT + 1);
  // Undefined/negative transfer dates sort below zero. Their amounts belong to
  // all-time spend, but cannot be safely assigned to any selected period.
  const invalidDate =
    period.from !== null || period.to !== null
      ? campaignId
        ? await ctx.db
            .query("payouts")
            .withIndex("by_campaignId_and_paymentStatus_and_transferredAt", (q) =>
              q
                .eq("campaignId", campaignId)
                .eq("paymentStatus", "transferred")
                .lt("transferredAt", 0),
            )
            .first()
        : await ctx.db
            .query("payouts")
            .withIndex("by_companyId_and_paymentStatus_and_transferredAt", (q) =>
              q
                .eq("companyId", companyId)
                .eq("paymentStatus", "transferred")
                .lt("transferredAt", 0),
            )
            .first()
      : null;
  let isPartial = rows.length > ANALYTICS_PAYOUT_LIMIT || invalidDate !== null;
  const payments: Doc<"payouts">[] = [];
  for (const payout of rows.slice(0, ANALYTICS_PAYOUT_LIMIT)) {
    if (!inAnalyticsPeriod(payout.transferredAt, period)) {
      if (
        payout.transferredAt === undefined ||
        !Number.isSafeInteger(payout.transferredAt) ||
        payout.transferredAt < 0
      )
        isPartial = true;
      continue;
    }
    if (
      payout.companyId !== companyId ||
      (campaignId !== undefined && payout.campaignId !== campaignId) ||
      payout.currency !== "usd" ||
      !Number.isSafeInteger(payout.amount) ||
      payout.amount < 0
    ) {
      isPartial = true;
      continue;
    }
    payments.push(payout);
  }
  return { payments, isPartial };
}

export function companyCampaignJoins(ctx: QueryCtx, companyId: Id<"companies">) {
  const joins = new Map<Id<"campaigns">, ReturnType<typeof campaignJoins>>();
  return (id: Id<"campaigns">) => {
    if (!joins.has(id)) joins.set(id, campaignJoins(ctx, companyId, id));
    return joins.get(id)!;
  };
}
