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
  // The WorkOS membership this row mirrors, recorded so a response or webhook
  // that arrives out of order cannot undo a newer change (docs/BACKEND.md,
  // "Membership ordering"). Rows written before these existed leave them unset.
  workosMembershipId: v.optional(v.string()),
  // WorkOS's `updatedAt` for that membership, in ms. The row only moves forward.
  workosUpdatedAt: v.optional(v.number()),
  // Set once WorkOS has deleted `workosMembershipId`. WorkOS never revives a
  // membership id, so later events for it are ignored; a rejoin is a new id.
  workosMembershipDeleted: v.optional(v.boolean()),
  // A reservation taken before an admin is demoted, removed, or deletes their
  // own account, so two admins cannot each drop the other. `...ClaimedAt` doubles
  // as the token that releases it; `...ClaimedBy` is the admin who took it.
  adminDropClaimedAt: v.optional(v.number()),
  adminDropClaimedBy: v.optional(v.id("companyUsers")),
})
  // Convex indexes are not unique; applyMembership enforces one company per user.
  .index("by_userId", ["userId"])
  .index("by_userId_and_isActive", ["userId", "isActive"])
  .index("by_companyId", ["companyId"])
  .index("by_companyId_and_role_and_isActive", ["companyId", "role", "isActive"])
  .index("by_userId_and_companyId", ["userId", "companyId"]);
