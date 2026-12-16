import { defineTable } from "convex/server";
import { v } from "convex/values";

export const payoutApprovalStatus = v.union(v.literal("pending"), v.literal("approved"));
export const payoutApprovalSource = v.union(v.literal("company"), v.literal("automatic"));
export const payoutPaymentStatus = v.union(
  v.literal("notStarted"),
  v.literal("queued"),
  v.literal("processing"),
  v.literal("needsAttention"),
  v.literal("transferred"),
);

/** An earned payment obligation, separate from payment-provider attempts and bank payouts. */
export const payoutsTable = defineTable({
  assignmentId: v.id("assignments"),
  // Derived from the source post on new writes; legacy rows remain readable.
  deliverableId: v.optional(v.id("deliverables")),
  // Copied from the assignment. History remains scoped even if its parents disappear.
  creatorId: v.id("creators"),
  companyId: v.id("companies"),
  campaignId: v.id("campaigns"),
  // Caller-supplied earning-event key, stable across retries within an assignment.
  // createPayout enforces uniqueness transactionally.
  sourceKey: v.string(),
  postId: v.id("posts"),
  earningPeriod: v.optional(v.object({ startsAt: v.number(), endsAt: v.number() })),
  // Positive safe integer currency minor units (e.g. cents for USD, yen for JPY).
  // createPayout validates money bounds and the lowercase currency code.
  amount: v.number(),
  currency: v.string(),
  reviewRequestedAt: v.number(), // Unix milliseconds.
  approvalDueAt: v.number(), // Original Unix-ms deadline, preserved through dispute holds.
  approvalStatus: payoutApprovalStatus,
  approvedAt: v.optional(v.number()),
  approvalSource: v.optional(payoutApprovalSource),
  approvedBy: v.optional(v.id("users")),
  paymentStatus: payoutPaymentStatus,
  // When charging last claimed it. A retried payout keeps its old approval, so
  // recovery measures a stalled charge from here instead.
  queuedAt: v.optional(v.number()),
  // Transfer to the creator's provider balance, not confirmation of a bank payout.
  transferredAt: v.optional(v.number()),
})
  .index("by_creatorId_and_reviewRequestedAt", ["creatorId", "reviewRequestedAt"])
  .index("by_creatorId_and_approvalStatus_and_reviewRequestedAt", [
    "creatorId",
    "approvalStatus",
    "reviewRequestedAt",
  ])
  .index("by_companyId_and_reviewRequestedAt", ["companyId", "reviewRequestedAt"])
  .index("by_companyId_and_transferredAt", ["companyId", "transferredAt"])
  // Company Analytics filters successful transfer dates before applying its shared read bound.
  .index("by_companyId_and_paymentStatus_and_transferredAt", [
    "companyId",
    "paymentStatus",
    "transferredAt",
  ])
  .index("by_companyId_and_approvalStatus_and_reviewRequestedAt", [
    "companyId",
    "approvalStatus",
    "reviewRequestedAt",
  ])
  .index("by_companyId_and_approvalStatus_and_approvedAt", [
    "companyId",
    "approvalStatus",
    "approvedAt",
  ])
  .index("by_assignmentId_and_reviewRequestedAt", ["assignmentId", "reviewRequestedAt"])
  .index("by_assignmentId_and_approvalStatus_and_reviewRequestedAt", [
    "assignmentId",
    "approvalStatus",
    "reviewRequestedAt",
  ])
  .index("by_campaignId_and_reviewRequestedAt", ["campaignId", "reviewRequestedAt"])
  .index("by_campaignId_and_paymentStatus_and_transferredAt", [
    "campaignId",
    "paymentStatus",
    "transferredAt",
  ])
  .index("by_postId_and_paymentStatus", ["postId", "paymentStatus"])
  .index("by_campaignId_and_approvalStatus_and_reviewRequestedAt", [
    "campaignId",
    "approvalStatus",
    "reviewRequestedAt",
  ])
  // Campaign spend totals read only transferred payouts.
  .index("by_campaignId_and_paymentStatus", ["campaignId", "paymentStatus"])
  .index("by_reviewRequestedAt", ["reviewRequestedAt"])
  .index("by_approvalStatus_and_reviewRequestedAt", ["approvalStatus", "reviewRequestedAt"])
  .index("by_assignmentId_and_sourceKey", ["assignmentId", "sourceKey"])
  .index("by_assignmentId_and_deliverableId", ["assignmentId", "deliverableId"])
  .index("by_approvalStatus_and_approvalDueAt", ["approvalStatus", "approvalDueAt"])
  // Recovery finds a company's or creator's payouts needing attention once the
  // company saves a card or the creator's Stripe account is ready again.
  .index("by_companyId_and_paymentStatus", ["companyId", "paymentStatus"])
  .index("by_creatorId_and_paymentStatus", ["creatorId", "paymentStatus"])
  // Recovery finds payouts claimed for charging that never started.
  .index("by_paymentStatus_and_queuedAt", ["paymentStatus", "queuedAt"])
  // Collection finds approved payouts not yet charged, oldest approval first.
  .index("by_approvalStatus_and_paymentStatus_and_approvedAt", [
    "approvalStatus",
    "paymentStatus",
    "approvedAt",
  ]);
