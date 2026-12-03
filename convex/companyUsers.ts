import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, type ActionCtx } from "./_generated/server";
import { companyAdminAction, companyQuery } from "./lib/functions";
import { membershipFrom } from "./lib/identity";
import { apiError } from "./lib/errors";
import {
  findWorkosMembershipId,
  isDefiniteWorkosRefusal,
  removeWorkosMembership,
  updateWorkosMembershipRole,
} from "./lib/workos";
import {
  ADMIN_DROP_CLAIM_MS,
  claimAdminDrop,
  companyMember,
  listCompanyUsers,
  releaseAdminDrop as releaseAdminDropModel,
  requireManageableMember,
} from "./models/companyUsers";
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

type PreparedChange = {
  workosUserId: string;
  currentRole: "admin" | "member";
  claimedAt: number | null;
};

/**
 * Releases an admin-drop reservation after a failure. The caller rethrows the
 * original error whatever happens here: a failed release only means the
 * reservation lives until it expires.
 */
export async function releaseAfterFailure(
  ctx: Pick<ActionCtx, "runMutation">,
  membershipId: Id<"companyUsers">,
  claimedAt: number | null,
): Promise<void> {
  if (claimedAt === null) return;
  try {
    await ctx.runMutation(internal.companyUsers.releaseAdminDrop, { membershipId, claimedAt });
  } catch (releaseError) {
    console.error("could not release admin drop reservation", { membershipId, releaseError });
  }
}

/**
 * Changes a teammate's role. WorkOS holds the role, so it is changed there and
 * the row stores the membership WorkOS returns; the
 * `organization_membership.updated` webhook re-applies the same version, and
 * older versions are skipped. Asking for the role they already have does
 * nothing.
 *
 * Demoting an admin first reserves them (see `claimAdminDrop`), so two admins
 * demoting each other cannot leave the company with none.
 *
 * Safe to retry.
 *
 * @throws `not_found` if the member is missing, in another company, or WorkOS
 * has no active membership for them.
 * @throws `invalid_state` with reason `cannot_change_own_role`, `last_admin`, or
 * `change_in_progress`.
 * @throws `upstream_failure` if WorkOS rejects the change.
 */
export const update = companyAdminAction({
  args: { membershipId: v.id("companyUsers"), role: companyRole },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target: PreparedChange = await ctx.runMutation(internal.companyUsers.prepareChange, {
      membershipId: args.membershipId,
      companyId: ctx.membership.companyId,
      actorMembershipId: ctx.membership._id,
      nextRole: args.role,
    });
    if (target.currentRole === args.role) return null;

    let workosMembershipId: string;
    try {
      const found = await findWorkosMembershipId(ctx.orgId, target.workosUserId);
      if (found === null) throw apiError("not_found", { resource: "member" });
      workosMembershipId = found;
    } catch (error) {
      await releaseAfterFailure(ctx, args.membershipId, target.claimedAt);
      throw error;
    }

    let updated: Awaited<ReturnType<typeof updateWorkosMembershipRole>>;
    try {
      updated = await updateWorkosMembershipRole(workosMembershipId, args.role);
    } catch (error) {
      if (isDefiniteWorkosRefusal(error)) {
        await releaseAfterFailure(ctx, args.membershipId, target.claimedAt);
      }
      throw error;
    }
    await ctx.runMutation(internal.companyUsers.applyWorkosMembership, {
      userId: updated.userId,
      organizationId: updated.organizationId,
      roleSlug: updated.role.slug,
      status: updated.status,
      workosMembershipId: updated.id,
      updatedAt: updated.updatedAt,
      companyUserId: args.membershipId,
      claimedAt: target.claimedAt,
    });
    return null;
  },
});

/**
 * Removes a teammate from the caller's company. They lose access, and their
 * account is deactivated as having left; their past work stays attributed to
 * them. Both effects land when WorkOS confirms, and the
 * `organization_membership.deleted` webhook re-applies them harmlessly.
 *
 * Removing an admin first reserves them (see `claimAdminDrop`), so the company
 * keeps another admin even when two admins remove each other.
 *
 * @throws `not_found` if the member is missing, in another company, or already removed.
 * @throws `invalid_state` with reason `cannot_remove_self`, `last_admin`, or
 * `change_in_progress`.
 * @throws `upstream_failure` if WorkOS rejects the removal.
 */
export const remove = companyAdminAction({
  args: { membershipId: v.id("companyUsers") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const target: PreparedChange = await ctx.runMutation(internal.companyUsers.prepareChange, {
      membershipId: args.membershipId,
      companyId: ctx.membership.companyId,
      actorMembershipId: ctx.membership._id,
    });

    let workosMembershipId: string | null;
    try {
      workosMembershipId = await findWorkosMembershipId(ctx.orgId, target.workosUserId);
    } catch (error) {
      await releaseAfterFailure(ctx, args.membershipId, target.claimedAt);
      throw error;
    }
    // WorkOS has already dropped them, so only our own record is left to end.
    if (workosMembershipId !== null) {
      try {
        await removeWorkosMembership(workosMembershipId);
      } catch (error) {
        if (isDefiniteWorkosRefusal(error)) {
          await releaseAfterFailure(ctx, args.membershipId, target.claimedAt);
        }
        throw error;
      }
    }
    await ctx.runMutation(internal.companyUsers.applyRemoval, {
      workosUserId: target.workosUserId,
      organizationId: ctx.orgId,
      workosMembershipId,
      companyUserId: args.membershipId,
      claimedAt: target.claimedAt,
    });
    return null;
  },
});

/**
 * The teammate to change, once the caller is allowed to change them. Dropping
 * an admin reserves them in the same transaction, before WorkOS is called.
 */
export const prepareChange = internalMutation({
  args: {
    membershipId: v.id("companyUsers"),
    companyId: v.id("companies"),
    actorMembershipId: v.id("companyUsers"),
    nextRole: v.optional(companyRole),
  },
  returns: v.object({
    workosUserId: v.string(),
    currentRole: companyRole,
    claimedAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, args) => {
    const { membership, user } = await requireManageableMember(ctx, args);
    const dropsAdmin =
      membership.role === "admin" && (args.nextRole === undefined || args.nextRole === "member");
    const claimedAt = dropsAdmin
      ? await claimAdminDrop(ctx, membership, args.actorMembershipId)
      : null;
    if (claimedAt !== null) {
      await ctx.scheduler.runAfter(ADMIN_DROP_CLAIM_MS, internal.companyUsers.releaseAdminDrop, {
        membershipId: membership._id,
        claimedAt,
      });
    }
    return { workosUserId: user.workosId, currentRole: membership.role, claimedAt };
  },
});

/** Writes the membership WorkOS returned after a role change. */
export const applyWorkosMembership = internalMutation({
  args: {
    userId: v.string(),
    organizationId: v.string(),
    roleSlug: v.string(),
    status: v.string(),
    workosMembershipId: v.string(),
    updatedAt: v.string(),
    companyUserId: v.id("companyUsers"),
    claimedAt: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await syncMembership(
      ctx,
      membershipFrom({
        id: args.workosMembershipId,
        userId: args.userId,
        organizationId: args.organizationId,
        role: { slug: args.roleSlug },
        status: args.status,
        updatedAt: args.updatedAt,
      }),
    );
    if (args.claimedAt !== null)
      await releaseAdminDropModel(ctx, args.companyUserId, args.claimedAt);
    return null;
  },
});

/** Ends the membership WorkOS has removed. */
export const applyRemoval = internalMutation({
  args: {
    workosUserId: v.string(),
    organizationId: v.string(),
    workosMembershipId: v.union(v.string(), v.null()),
    companyUserId: v.id("companyUsers"),
    claimedAt: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await removeMembership(ctx, {
      workosUserId: args.workosUserId,
      organizationId: args.organizationId,
      workosMembershipId: args.workosMembershipId ?? undefined,
      // With no id, the lookup found no active membership, so WorkOS deleted nothing.
      deleted: args.workosMembershipId !== null,
    });
    if (args.claimedAt !== null)
      await releaseAdminDropModel(ctx, args.companyUserId, args.claimedAt);
    return null;
  },
});

/** Clears an admin-drop reservation: by expiry, or after a failure that changed nothing. */
export const releaseAdminDrop = internalMutation({
  args: { membershipId: v.id("companyUsers"), claimedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await releaseAdminDropModel(ctx, args.membershipId, args.claimedAt);
    return null;
  },
});
