import { defineTable } from "convex/server";
import { v } from "convex/values";

export const companiesTable = defineTable({
  workosId: v.string(),
  name: v.string(),
  nameKey: v.optional(v.string()),
  isActive: v.boolean(),
  profilePictureMediaId: v.optional(v.id("mediaUploads")),
  bannerMediaId: v.optional(v.id("mediaUploads")),
  website: v.optional(v.string()),
  description: v.optional(v.string()),
  countryOfResidence: v.optional(v.string()),
  industry: v.optional(v.string()),
  onboardingCompletedAt: v.optional(v.number()),
})
  .index("by_workosId", ["workosId"])
  .index("by_nameKey", ["nameKey"])
  .index("by_isActive", ["isActive"]);
