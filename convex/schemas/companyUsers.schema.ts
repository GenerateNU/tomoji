import { defineTable } from "convex/server";
import { v } from "convex/values";

export const companyRole = v.union(v.literal("admin"), v.literal("member"));

export const companyUsersTable = defineTable({
  userId: v.id("users"),
  companyId: v.id("companies"),
  role: companyRole,
  // Ended memberships are kept rather than deleted, because campaigns,
  // opportunities, submissions, and assignments all attribute work to a
  // companyUsers id.
  isActive: v.boolean(),
})
  // Convex indexes are not unique; applyMembership enforces one company per user.
  .index("by_userId", ["userId"])
  .index("by_userId_and_isActive", ["userId", "isActive"])
  .index("by_companyId", ["companyId"])
  .index("by_companyId_and_role_and_isActive", ["companyId", "role", "isActive"])
  .index("by_userId_and_companyId", ["userId", "companyId"]);
