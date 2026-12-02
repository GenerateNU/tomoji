import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireIdentity } from "./lib/authz";
import { apiError } from "./lib/errors";
import { operatorMutation, operatorQuery } from "./lib/functions";
import { findOrgId } from "./lib/identity";
import { requireMembership } from "./models/companyUsers";
import { getUserByWorkosId, listUsers, setUserActive } from "./models/users";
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
