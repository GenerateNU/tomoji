import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, query } from "./_generated/server";
import { claimAndScheduleAdminDrop, releaseAfterFailure } from "./lib/adminDrop";
import { requireIdentity } from "./lib/authz";
import { apiError } from "./lib/errors";
import {
  authedAction,
  companyAction,
  companyQuery,
  operatorMutation,
  operatorQuery,
} from "./lib/functions";
import { findOrgId } from "./lib/identity";
import { deleteWorkosUser, isDefiniteWorkosRefusal, updateWorkosUser } from "./lib/workos";
import { hasOtherActiveAdmin, releaseAdminDrop, requireMembership } from "./models/companyUsers";
import {
  deactivateUser,
  getUserByWorkosId,
  listUsers,
  setUserActive,
  splitFullName,
  upsertUser,
} from "./models/users";
import schema from "./schema";
import { companyRole } from "./schemas/companyUsers.schema";
import { userRole } from "./schemas/users.schema";

const identityFields = {
  synced: v.literal(true),
  userId: v.id("users"),
  firstName: v.string(),
  lastName: v.string(),
  email: v.string(),
  profilePictureMediaId: v.optional(v.id("mediaUploads")),
};

const meResult = v.union(
  v.object({ synced: v.literal(false) }),
  v.object({ ...identityFields, role: v.literal("creator") }),
  v.object({ ...identityFields, role: v.literal("operator") }),
  v.object({
    ...identityFields,
    role: v.literal("company"),
    orgId: v.string(),
    companyRole,
  }),
);

export const me = query({
  args: {},
  returns: meResult,
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const user = await getUserByWorkosId(ctx, identity.subject);

    // `synced: false` is the window before the WorkOS webhook has landed.
    if (user === null) return { synced: false as const };
    if (!user.isActive) throw apiError("account_deactivated");

    const base = {
      synced: true as const,
      userId: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      profilePictureMediaId: user.profilePictureMediaId,
    };

    if (user.role !== "company") return { ...base, role: user.role };

    // A self-serve signup creates its organization while already signed in, so
    // the token it holds was minted before the membership existed and carries
    // no organization. The client re-scopes the session straight after; until
    // that lands the account is no more ready than one awaiting its webhook.
    const orgId = findOrgId(identity);
    if (orgId === null) return { synced: false as const };

    // The membership row is authoritative. The token's role claim can be stale
    // until it refreshes, and `companyContext` already reads it from here.
    const membership = await requireMembership(ctx, user._id, orgId);
    return {
      ...base,
      role: "company" as const,
      orgId,
      companyRole: membership.role,
    };
  },
});

/** A directory row. Company users carry the company they belong to. */
const userDirectoryRow = schema.doc("users").extend({
  company: v.optional(
    v.object({ companyId: v.id("companies"), name: v.string(), role: companyRole }),
  ),
});

/**
 * Lists users for operators, newest first. `role` picks one account type,
 * `search` matches a name or email, and inactive accounts are left out unless
 * `includeInactive` is set.
 */
export const list = operatorQuery({
  args: {
    role: v.optional(userRole),
    includeInactive: v.optional(v.boolean()),
    search: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(userDirectoryRow),
  handler: async (ctx, args) => {
    return await listUsers(ctx, args);
  },
});

/**
 * Activates or deactivates an account. Deactivation is our soft delete: the
 * row and everything referencing it stay, but `requireUser` refuses the caller.
 * WorkOS removing someone from their company deactivates them automatically.
 *
 * @throws `not_found` if the user does not exist.
 * @throws `invalid_state` with `no_active_membership` when activating a company
 * user who has no active membership.
 * @throws `invalid_state` with `email_in_use` when activating a duplicate-email
 * account whose email another account still holds.
 */
export const setActive = operatorMutation({
  args: { userId: v.id("users"), isActive: v.boolean() },
  returns: schema.doc("users"),
  handler: async (ctx, args) => {
    return await setUserActive(ctx, args.userId, args.isActive);
  },
});

/**
 * Renames the caller. The first word of `name` is the first name and the rest
 * the last name. WorkOS holds the name, so it is changed there first and the
 * row stores what WorkOS returns; the `user.updated` webhook repeats the same
 * write harmlessly.
 *
 * Safe to retry.
 *
 * @throws `invalid_state` with reason `name_blank` or `name_too_long`.
 * @throws `upstream_failure` if WorkOS rejects the change.
 */
export const updateMe = authedAction({
  args: { name: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const names = splitFullName(args.name);
    const updated = await updateWorkosUser(ctx.user.workosId, names);
    await ctx.runMutation(internal.users.applyProfile, {
      workosId: ctx.user.workosId,
      email: updated.email,
      firstName: updated.firstName,
      lastName: updated.lastName,
    });
    return null;
  },
});

/**
 * Whether the caller may delete their own account right now, so a client can
 * explain the refusal before asking. `removeMe` enforces the same rule.
 */
export const removeMeStatus = companyQuery({
  args: {},
  returns: v.union(
    v.object({ allowed: v.literal(true), reason: v.null() }),
    v.object({
      allowed: v.literal(false),
      reason: v.union(v.literal("last_admin"), v.literal("change_in_progress")),
    }),
  ),
  handler: async (ctx) => {
    const { membership } = ctx;
    if (membership.role === "admin") {
      // Another admin's reservation of the caller is in flight; the caller's own
      // is a retry and is not in the way.
      if (
        membership.adminDropClaimedAt !== undefined &&
        membership.adminDropClaimedBy !== membership._id
      ) {
        return { allowed: false as const, reason: "change_in_progress" as const };
      }
      if (!(await hasOtherActiveAdmin(ctx, membership.companyId, membership._id))) {
        return { allowed: false as const, reason: "last_admin" as const };
      }
    }
    return { allowed: true as const, reason: null };
  },
});

/**
 * Deletes the caller's own account. Company users only, and never a company's
 * last admin, who would leave no one able to manage it: an admin first reserves
 * themselves (see `claimAdminDrop`), so two admins deleting themselves at once
 * cannot both succeed. Campaigns and payments stay with the company; the
 * account is deactivated, not erased.
 *
 * Retrying after success fails with `account_deactivated`, which a client can
 * treat as done.
 *
 * @throws `invalid_state` with reason `last_admin` or `change_in_progress`.
 * @throws `upstream_failure` if WorkOS rejects the deletion.
 */
export const removeMe = companyAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const reserved: { workosId: string; claimedAt: number | null } = await ctx.runMutation(
      internal.users.reserveSelfDeletion,
      { membershipId: ctx.membership._id },
    );
    try {
      await deleteWorkosUser(reserved.workosId);
    } catch (error) {
      // Unless WorkOS definitely refused, it may have deleted the user, so the
      // reservation stays until it expires.
      if (isDefiniteWorkosRefusal(error)) {
        await releaseAfterFailure(ctx, ctx.membership._id, reserved.claimedAt);
      }
      throw error;
    }
    await ctx.runMutation(internal.users.applyDeletion, {
      workosId: reserved.workosId,
      membershipId: ctx.membership._id,
      claimedAt: reserved.claimedAt,
    });
    return null;
  },
});

/** Writes the profile WorkOS returned after a rename. */
export const applyProfile = internalMutation({
  args: {
    workosId: v.string(),
    email: v.string(),
    firstName: v.union(v.string(), v.null()),
    lastName: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await upsertUser(ctx, args);
    return null;
  },
});

/**
 * The WorkOS id to delete, once the caller is allowed to delete themselves. An
 * admin is reserved in the same transaction, before WorkOS is called.
 */
export const reserveSelfDeletion = internalMutation({
  args: { membershipId: v.id("companyUsers") },
  returns: v.object({ workosId: v.string(), claimedAt: v.union(v.number(), v.null()) }),
  handler: async (ctx, args) => {
    const membership = await ctx.db.get("companyUsers", args.membershipId);
    if (membership === null) throw apiError("not_found", { resource: "member" });
    const user = await ctx.db.get("users", membership.userId);
    if (user === null) throw apiError("not_found", { resource: "user" });
    const claimedAt =
      membership.role === "admin"
        ? await claimAndScheduleAdminDrop(ctx, membership, membership._id)
        : null;
    return { workosId: user.workosId, claimedAt };
  },
});

/**
 * Deactivates the account WorkOS has deleted, ends its membership, and ends the
 * reservation. The membership must end too: left active, it would still count
 * the account among the company's admins (and their notifications), and
 * `setUserActive` would let an operator revive an account WorkOS no longer has.
 * Deleting the user deleted its memberships in WorkOS, so the row is marked
 * deleted and a late upsert for it cannot reopen it.
 */
export const applyDeletion = internalMutation({
  args: {
    workosId: v.string(),
    membershipId: v.id("companyUsers"),
    claimedAt: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deactivateUser(ctx, args.workosId);
    const membership = await ctx.db.get("companyUsers", args.membershipId);
    if (membership !== null && membership.isActive) {
      await ctx.db.patch("companyUsers", membership._id, {
        isActive: false,
        workosMembershipDeleted: true,
      });
    }
    if (args.claimedAt !== null) await releaseAdminDrop(ctx, args.membershipId, args.claimedAt);
    return null;
  },
});
