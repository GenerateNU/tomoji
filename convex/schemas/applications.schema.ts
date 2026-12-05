import { defineTable } from "convex/server";
import { v } from "convex/values";

export const applicationStatus = v.union(
  v.literal("pending"),
  v.literal("offered"),
  v.literal("accepted"),
  v.literal("declined"),
  v.literal("rejected"),
  v.literal("offerExpired"),
  v.literal("opportunityFull"),
  v.literal("opportunityClosed"),
);

export const applicationsTable = defineTable({
  opportunityId: v.id("opportunities"),
  creatorId: v.id("creators"),
  companyId: v.id("companies"),
  note: v.optional(v.string()), // Creators may apply with their profile alone.
  status: applicationStatus,
  statusLastUpdatedAt: v.optional(v.number()), // Unix milliseconds; set on every status change.
  offerExpiresAt: v.optional(v.number()), // Unix milliseconds.
  offerAcceptedAt: v.optional(v.number()), // Unix milliseconds.
})
  .index("by_companyId_and_status", ["companyId", "status"])
  .index("by_opportunityId_and_creatorId", ["opportunityId", "creatorId"])
  .index("by_opportunityId_and_status", ["opportunityId", "status"])
  .index("by_creatorId_and_status", ["creatorId", "status"])
  .index("by_companyId_and_status_and_offerExpiresAt", ["companyId", "status", "offerExpiresAt"])
  .index("by_status_and_offerExpiresAt", ["status", "offerExpiresAt"]);
