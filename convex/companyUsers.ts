import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery } from "./_generated/server";
import { companyAdminAction, companyQuery } from "./lib/functions";
import { membershipFrom } from "./lib/identity";
import { apiError } from "./lib/errors";
import {
  findWorkosMembershipId,
  removeWorkosMembership,
  updateWorkosMembershipRole,
} from "./lib/workos";
import { companyMember, listCompanyUsers, requireManageableMember } from "./models/companyUsers";
import { removeMembership, syncMembership } from "./models/users";
import { companyRole } from "./schemas/companyUsers.schema";

/** Lists the active members of the caller's company with cursor pagination. */
export const list = companyQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(companyMember),
  handler: async (ctx, args) => {
    return await listCompanyUsers(ctx, ctx.membership.companyId, args.paginationOpts);
  },
});

/**
 * Changes a teammate's role. WorkOS holds the role, so it is changed there and
 * the row stores the membership WorkOS returns; the
 * `organization_membership.updated` webhook repeats the same write harmlessly.
 * Asking for the role they already have does nothing.
 *
 * Safe to retry.
 *
 * @throws `not_found` if the member is missing, in another company, or WorkOS
 * has no active membership for them.
 * @throws `invalid_state` with reason `cannot_change_own_role` or `last_admin`.
 * @throws `upstream_failure` if WorkOS rejects the change.
 */
export const update = companyAdminAction({
  args: { membershipId: v.id("companyUsers"), role: companyRole },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target: { workosUserId: string; currentRole: "admin" | "member" } = await ctx.runQuery(
      internal.companyUsers.manageable,
      {
        membershipId: args.membershipId,
        companyId: ctx.membership.companyId,
        actorMembershipId: ctx.membership._id,
        nextRole: args.role,
      },
    );
    if (target.currentRole === args.role) return null;

    const workosMembershipId = await findWorkosMembershipId(ctx.orgId, target.workosUserId);
    if (workosMembershipId === null) throw apiError("not_found", { resource: "member" });
    const updated = await updateWorkosMembershipRole(workosMembershipId, args.role);
    await ctx.runMutation(internal.companyUsers.applyWorkosMembership, {
      userId: updated.userId,
      organizationId: updated.organizationId,
      roleSlug: updated.role.slug,
      status: updated.status,
    });
    return null;
  },
});

/**
 * Removes a teammate from the caller's company. They lose access, and their
 * account is deactivated as having left; their past work stays attributed to
 * them. Both effects land when WorkOS confirms, and the
 * `organization_membership.deleted` webhook repeats them harmlessly.
 *
 * @throws `not_found` if the member is missing, in another company, or already removed.
 * @throws `invalid_state` with reason `cannot_remove_self`.
 * @throws `upstream_failure` if WorkOS rejects the removal.
 */
export const remove = companyAdminAction({
  args: { membershipId: v.id("companyUsers") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target: { workosUserId: string; currentRole: "admin" | "member" } = await ctx.runQuery(
      internal.companyUsers.manageable,
      {
        membershipId: args.membershipId,
        companyId: ctx.membership.companyId,
        actorMembershipId: ctx.membership._id,
      },
    );
    const workosMembershipId = await findWorkosMembershipId(ctx.orgId, target.workosUserId);
    // WorkOS has already dropped them, so only our own record is left to end.
    if (workosMembershipId !== null) await removeWorkosMembership(workosMembershipId);
    await ctx.runMutation(internal.companyUsers.applyRemoval, {
      workosUserId: target.workosUserId,
      organizationId: ctx.orgId,
    });
    return null;
  },
});

/** The teammate to change, once the caller is allowed to change them. */
export const manageable = internalQuery({
  args: {
    membershipId: v.id("companyUsers"),
    companyId: v.id("companies"),
    actorMembershipId: v.id("companyUsers"),
    nextRole: v.optional(companyRole),
  },
  returns: v.object({ workosUserId: v.string(), currentRole: companyRole }),
  handler: async (ctx, args) => {
    const { membership, user } = await requireManageableMember(ctx, args);
    return { workosUserId: user.workosId, currentRole: membership.role };
  },
});

/** Writes the membership WorkOS returned after a role change. */
export const applyWorkosMembership = internalMutation({
  args: {
    userId: v.string(),
    organizationId: v.string(),
    roleSlug: v.string(),
    status: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await syncMembership(
      ctx,
      membershipFrom({
        userId: args.userId,
        organizationId: args.organizationId,
        role: { slug: args.roleSlug },
        status: args.status,
      }),
    );
    return null;
  },
});

/** Ends the membership WorkOS has removed. */
export const applyRemoval = internalMutation({
  args: { workosUserId: v.string(), organizationId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeMembership(ctx, args);
    return null;
  },
});
