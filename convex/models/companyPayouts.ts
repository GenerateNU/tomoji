import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { amounts, sumAmounts } from "./companyHome";
import { hasOpenDispute } from "./disputes";
import { creatorName } from "./notifications";
import { requirePaymentMethod } from "./stripeCustomers";
import { payoutView, toPayoutView, type PayoutViewer } from "./payouts";

/** Pay All approves at most this many payouts in one transaction. */
export const MAX_APPROVE_MANY = 50;
// Totals read at most this many payouts per payment status; past it `isPartial` is set.
const TOTALS_LIMIT = 2_000;
// Calculations recorded for one deliverable: a few weekly periods per component.
const CALCULATION_LIMIT = 200;

export const companyPayoutArgs = v.object({
  // `pending` is the All tab (awaiting approval); `approved` is Past Payments.
  tab: v.union(v.literal("pending"), v.literal("approved")),
  paginationOpts: paginationOptsValidator,
});
export type CompanyPayoutArgs = Infer<typeof companyPayoutArgs>;

export const companyPayoutRow = payoutView.extend({
  // Null when the parent was deleted; the payout itself stays visible.
  campaignTitle: v.union(v.string(), v.null()),
  // The creator's full name, for sorting; empty when they have none on file.
  creatorName: v.string(),
  cpmRateCents: v.union(v.number(), v.null()),
  fixedFeeCents: v.union(v.number(), v.null()),
  // What this payout is made of. Null when no calculation records it, such as
  // a payout created before settlement evidence was kept.
  earnings: v.union(v.object({ variableCents: v.number(), fixedCents: v.number() }), v.null()),
  // Why the payment didn't go through, from its latest attempt, while it needs
  // attention: a charge block such as `payout_disputed` or `company_card_missing`,
  // or Stripe's decline code. Null otherwise.
  paymentIssue: v.union(v.string(), v.null()),
  // The open dispute on the assignment holding this payout, so the page can open
  // it. Null when there is none.
  openDisputeId: v.union(v.id("disputes"), v.null()),
});
export type CompanyPayoutRow = Infer<typeof companyPayoutRow>;

/**
 * One page of the company's payouts for the Pay out page, with the campaign,
 * the assignment's rates, and the CPM / fixed-fee split. Pending payouts come
 * newest review request first; approved payouts newest approval first.
 */
export async function listCompanyPayouts(
  ctx: QueryCtx,
  membership: Doc<"companyUsers">,
  { tab, paginationOpts }: CompanyPayoutArgs,
): Promise<PaginationResult<CompanyPayoutRow>> {
  const { companyId } = membership;
  const query =
    tab === "pending"
      ? ctx.db
          .query("payouts")
          .withIndex("by_companyId_and_approvalStatus_and_reviewRequestedAt", (q) =>
            q.eq("companyId", companyId).eq("approvalStatus", "pending"),
          )
      : ctx.db
          .query("payouts")
          .withIndex("by_companyId_and_approvalStatus_and_approvedAt", (q) =>
            q.eq("companyId", companyId).eq("approvalStatus", "approved"),
          );
  const result = await query.order("desc").paginate(paginationOpts);
  const viewer: PayoutViewer = { role: "company", companyId, companyRole: membership.role };
  const page = await Promise.all(
    result.page.map(async (payout) => {
      const [assignment, campaign, openDispute, earnings, name, paymentIssue] = await Promise.all([
        ctx.db.get("assignments", payout.assignmentId),
        ctx.db.get("campaigns", payout.campaignId),
        ctx.db
          .query("disputes")
          .withIndex("by_assignmentId_and_status", (q) =>
            q.eq("assignmentId", payout.assignmentId).eq("status", "open"),
          )
          .first(),
        earningsOf(ctx, payout),
        creatorName(ctx, payout.creatorId),
        paymentIssueOf(ctx, payout),
      ]);
      return {
        ...toPayoutView(payout, viewer, openDispute !== null),
        campaignTitle: campaign?.title ?? null,
        creatorName: name,
        cpmRateCents: assignment?.cpmRateCents ?? null,
        fixedFeeCents: assignment?.fixedFeeCents ?? null,
        earnings,
        paymentIssue,
        openDisputeId: openDispute?._id ?? null,
      };
    }),
  );
  return { ...result, page };
}

/** The latest attempt's failure reason, while the payout needs attention. */
async function paymentIssueOf(ctx: QueryCtx, payout: Doc<"payouts">): Promise<string | null> {
  if (payout.paymentStatus !== "needsAttention") return null;
  const latest = await ctx.db
    .query("payments")
    .withIndex("by_payoutId_and_attempt", (q) => q.eq("payoutId", payout._id))
    .order("desc")
    .first();
  // A payout flagged without an attempt, such as a creator with no Stripe account.
  return latest?.failureCode ?? "unknown";
}

/** Sums the recorded calculations that settled into this payout. */
async function earningsOf(
  ctx: QueryCtx,
  payout: Doc<"payouts">,
): Promise<CompanyPayoutRow["earnings"]> {
  if (payout.deliverableId === undefined) return null;
  const calculations = await ctx.db
    .query("earningCalculations")
    .withIndex("by_assignmentId_and_deliverableId", (q) =>
      q.eq("assignmentId", payout.assignmentId).eq("deliverableId", payout.deliverableId!),
    )
    .take(CALCULATION_LIMIT);
  const settled = calculations.filter(
    (row) => row.payoutId === payout._id && row.status === "recorded",
  );
  if (settled.length === 0) return null;
  return settled.reduce(
    (sum, row) => ({
      variableCents: sum.variableCents + (row.newVariableCents ?? 0),
      fixedCents: sum.fixedCents + (row.newFixedCents ?? 0),
    }),
    { variableCents: 0, fixedCents: 0 },
  );
}

export const companyPayoutTotals = v.object({
  // Transferred to creators' Stripe balances.
  paidOut: amounts,
  // Everything earned but not yet transferred: pending review, approved, or mid-payment.
  owed: amounts,
  isPartial: v.boolean(),
});

const UNPAID_STATUSES = ["notStarted", "queued", "processing", "needsAttention"] as const;

/** The Total Paid Out and Total Owed stats, per currency. */
export async function getCompanyPayoutTotals(
  ctx: QueryCtx,
  companyId: Id<"companies">,
): Promise<Infer<typeof companyPayoutTotals>> {
  const byStatus = (status: Doc<"payouts">["paymentStatus"]) =>
    ctx.db
      .query("payouts")
      .withIndex("by_companyId_and_paymentStatus", (q) =>
        q.eq("companyId", companyId).eq("paymentStatus", status),
      )
      .take(TOTALS_LIMIT + 1);
  const [transferred, ...unpaid] = await Promise.all([
    byStatus("transferred"),
    ...UNPAID_STATUSES.map(byStatus),
  ]);
  const groups = [transferred, ...unpaid];
  return {
    paidOut: sumAmounts(transferred.slice(0, TOTALS_LIMIT)),
    owed: sumAmounts(unpaid.flatMap((rows) => rows.slice(0, TOTALS_LIMIT))),
    isPartial: groups.some((rows) => rows.length > TOTALS_LIMIT),
  };
}

export const approveManyResult = v.object({
  approved: v.array(v.id("payouts")),
  skipped: v.array(
    v.object({
      payoutId: v.id("payouts"),
      reason: v.union(
        v.literal("payout_disputed"),
        v.literal("not_pending"),
        v.literal("not_found"),
      ),
    }),
  ),
});

/**
 * Pay All: approves each pending, undisputed payout of the caller's company in
 * one transaction. Payouts that can't be approved are reported, not thrown, so
 * one held payout doesn't block the rest. Duplicate ids are handled once.
 *
 * @throws `invalid_state` with `too_many_payouts` past {@link MAX_APPROVE_MANY}.
 * @throws `invalid_state` with `payment_method_required` without a usable card.
 */
export async function approveManyPayouts(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  payoutIds: Id<"payouts">[],
): Promise<Infer<typeof approveManyResult>> {
  if (payoutIds.length > MAX_APPROVE_MANY) {
    throw apiError("invalid_state", { reason: "too_many_payouts" });
  }
  await requirePaymentMethod(ctx, membership.companyId);
  const result: Infer<typeof approveManyResult> = { approved: [], skipped: [] };
  const now = Date.now();
  for (const payoutId of new Set(payoutIds)) {
    const payout = await ctx.db.get("payouts", payoutId);
    if (payout === null || payout.companyId !== membership.companyId) {
      result.skipped.push({ payoutId, reason: "not_found" });
    } else if (payout.approvalStatus !== "pending") {
      result.skipped.push({ payoutId, reason: "not_pending" });
    } else if (await hasOpenDispute(ctx, payout.assignmentId)) {
      result.skipped.push({ payoutId, reason: "payout_disputed" });
    } else {
      await ctx.db.patch("payouts", payoutId, {
        approvalStatus: "approved",
        approvalSource: "company",
        approvedBy: membership.userId,
        approvedAt: now,
      });
      result.approved.push(payoutId);
    }
  }
  return result;
}
