import { defineTable } from "convex/server";
import { v } from "convex/values";

/** Written only by the internal demo seeder; editable campaign text cannot grant cleanup access. */
export const analyticsDemoSeedsTable = defineTable({
  companyId: v.id("companies"),
  campaignId: v.id("campaigns"),
})
  .index("by_companyId", ["companyId"])
  .index("by_campaignId", ["campaignId"]);
