import { defineTable } from "convex/server";
import { v } from "convex/values";

export const campaignStatus = v.union(
  v.literal("draft"),
  v.literal("open"),
  v.literal("paused"),
  v.literal("closed"),
);

export const campaignsTable = defineTable({
  companyId: v.id("companies"),
  createdBy: v.id("companyUsers"),
  title: v.string(),
  description: v.string(),
  status: campaignStatus,
  // Server-managed while a campaign pause is still updating its opportunities.
  isPausingOpportunities: v.optional(v.boolean()),
  budgetCents: v.number(), // Nonnegative integer minor units; enforced by the model.
  // Retained only for compatibility with existing documents; never used for lifecycle decisions.
  startsAt: v.optional(v.number()),
  endsAt: v.optional(v.number()),
  closedAt: v.optional(v.number()), // Server-controlled effective close time; absent on legacy rows.
})
  .index("by_companyId", ["companyId"])
  .index("by_companyId_and_status", ["companyId", "status"]);
