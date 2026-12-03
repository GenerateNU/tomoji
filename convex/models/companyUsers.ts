import type { PaginationOptions, PaginationResult } from "convex/server";
import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { apiError } from "../lib/errors";
import { companyRole } from "../schemas/companyUsers.schema";
import { getCompanyByWorkosId } from "./companies";

/**
 * The user's current membership, ignoring companies they have left. A user can
 * hold several rows over time but only one that is active.
 */
export async function getCompanyUserByUserId(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
): Promise<Doc<"companyUsers"> | null> {
  return await ctx.db
    .query("companyUsers")
    .withIndex("by_userId_and_isActive", (q) => q.eq("userId", userId).eq("isActive", true))
    .unique();
}

export async function getCompanyUser(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  companyId: Id<"companies">,
): Promise<Doc<"companyUsers"> | null> {
  return await ctx.db
    .query("companyUsers")
    .withIndex("by_userId_and_companyId", (q) => q.eq("userId", userId).eq("companyId", companyId))
    .unique();
}

/**
 * A company member as returned to the client.
 * Deliberately narrower than the `users` document, which also holds `workosId`, `isActive`,
 * and the account-level `role`.
 */
export const companyMember = v.object({
  membershipId: v.id("companyUsers"),
  userId: v.id("users"),
  role: companyRole,
  firstName: v.string(),
  lastName: v.string(),
  email: v.string(),
  profilePictureMediaId: v.optional(v.id("mediaUploads")),
});

export type CompanyMember = Infer<typeof companyMember>;

/**
 * Returns one page of a company's active members, joined with their user
 * profile.
 * Inactive memberships and deactivated or missing user records are omitted.
 */
export async function listCompanyUsers(
  ctx: QueryCtx,
  companyId: Id<"companies">,
  paginationOpts: PaginationOptions,
): Promise<PaginationResult<CompanyMember>> {
  const result = await ctx.db
    .query("companyUsers")
    .withIndex("by_companyId", (q) => q.eq("companyId", companyId))
    .paginate(paginationOpts);

  const members = await Promise.all(
    result.page.map(async (membership): Promise<CompanyMember | null> => {
      if (!membership.isActive) return null;

      const user = await ctx.db.get("users", membership.userId);
      if (user === null) {
        console.error("dangling companyUsers row", {
          membershipId: membership._id,
          userId: membership.userId,
        });
        return null;
      }
      // A deactivated account is treated as deleted.
      if (!user.isActive) return null;
      return {
        membershipId: membership._id,
        userId: user._id,
        role: membership.role,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        profilePictureMediaId: user.profilePictureMediaId,
      };
    }),
  );

  return {
    ...result,
    page: members.filter((member): member is CompanyMember => member !== null),
  };
}

/**
 * Resolves the caller's membership in `orgId`, which is what proves they may
 * act on that company's data. Inactive companies cannot use company endpoints.
 * Returns the `companyUsers` row so callers get
 * both the `companyId` and the membership id for attribution.
 */
export async function requireMembership(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  orgId: string,
): Promise<Doc<"companyUsers">> {
  const company = await getCompanyByWorkosId(ctx, orgId);
  if (company === null) {
    throw apiError("not_synced", { orgId });
  }
  if (!company.isActive) {
    throw apiError("forbidden");
  }
  const membership = await getCompanyUser(ctx, userId, company._id);
  if (membership === null || !membership.isActive) {
    throw apiError("forbidden");
  }
  return membership;
}

/**
 * Whether the company has an active admin besides `excludeMembershipId`. An
 * admin only counts while both their membership and their account are active,
 * because a deactivated account cannot administer anything, and not while their
 * own removal or demotion is reserved, because that admin is about to leave.
 */
export async function hasOtherActiveAdmin(
  ctx: QueryCtx | MutationCtx,
  companyId: Id<"companies">,
  excludeMembershipId: Id<"companyUsers">,
): Promise<boolean> {
  const admins = ctx.db
    .query("companyUsers")
    .withIndex("by_companyId_and_role_and_isActive", (q) =>
      q.eq("companyId", companyId).eq("role", "admin").eq("isActive", true),
    );
  for await (const admin of admins) {
    if (admin._id === excludeMembershipId) continue;
    if (admin.adminDropClaimedAt !== undefined) continue;
    const user = await ctx.db.get("users", admin.userId);
    if (user !== null && user.isActive) return true;
  }
  return false;
}

/**
 * Refuses to let a company lose its last admin, who would be the only person
 * able to invite or manage anyone.
 *
 * @throws `invalid_state` with reason `last_admin`.
 */
export async function requireNotLastAdmin(
  ctx: QueryCtx | MutationCtx,
  membership: Doc<"companyUsers">,
): Promise<void> {
  if (membership.role !== "admin") return;
  if (!(await hasOtherActiveAdmin(ctx, membership.companyId, membership._id))) {
    throw apiError("invalid_state", { reason: "last_admin" });
  }
}

/** How long an admin-drop reservation lasts, the longest an action can run. */
export const ADMIN_DROP_CLAIM_MS = 10 * 60_000;

/**
 * Reserves an admin who is about to be demoted, removed, or delete their own
 * account, before WorkOS is asked to do it. Two admins dropping each other would
 * otherwise each pass the last-admin check and leave the company with none.
 * Convex runs the two claims one after the other, and a reserved admin no
 * longer counts as remaining, so the second is refused.
 *
 * The same actor claiming again, as a retry does, takes the reservation over
 * with a fresh time. The reservation expires on its own after
 * `ADMIN_DROP_CLAIM_MS`. Returns the claim time, which is the token
 * `releaseAdminDrop` needs.
 *
 * @throws `invalid_state` with reason `change_in_progress` if another admin
 * holds the reservation, or `last_admin` if no other unreserved admin remains.
 */
export async function claimAdminDrop(
  ctx: MutationCtx,
  membership: Doc<"companyUsers">,
  actorMembershipId: Id<"companyUsers">,
): Promise<number> {
  if (
    membership.adminDropClaimedAt !== undefined &&
    membership.adminDropClaimedBy !== actorMembershipId
  ) {
    throw apiError("invalid_state", { reason: "change_in_progress" });
  }
  await requireNotLastAdmin(ctx, membership);
  const claimedAt = Date.now();
  await ctx.db.patch("companyUsers", membership._id, {
    adminDropClaimedAt: claimedAt,
    adminDropClaimedBy: actorMembershipId,
  });
  await ctx.scheduler.runAfter(ADMIN_DROP_CLAIM_MS, internal.companyUsers.releaseAdminDrop, {
    membershipId: membership._id,
    claimedAt,
  });
  return claimedAt;
}

/**
 * Clears a reservation, but only the one `claimedAt` names: a retry that took
 * the reservation over, or one that already expired, is left alone.
 */
export async function releaseAdminDrop(
  ctx: MutationCtx,
  membershipId: Id<"companyUsers">,
  claimedAt: number,
): Promise<void> {
  const membership = await ctx.db.get("companyUsers", membershipId);
  if (membership === null || membership.adminDropClaimedAt !== claimedAt) return;
  await ctx.db.patch("companyUsers", membershipId, {
    adminDropClaimedAt: undefined,
    adminDropClaimedBy: undefined,
  });
}

type MembershipVersion = Pick<
  Doc<"companyUsers">,
  "workosMembershipId" | "workosUpdatedAt" | "workosMembershipDeleted"
>;

/**
 * Whether a WorkOS membership event is older than what the row already holds
 * and must be skipped. An `upsert` writes the membership active, an `end`
 * marks it inactive, and a `delete` is WorkOS deleting it.
 *
 * Stale means: the event would keep or reopen a membership id already deleted
 * (WorkOS never revives one); its `updatedAt` is older than the stored one; or
 * it deletes a membership other than the one the row now holds. An equal
 * `updatedAt` is the same version and is applied again. A delete of the held
 * membership is never skipped for its timestamp, since a deletion is final. A
 * row or event missing the fields is never stale.
 */
export function isStaleMembershipEvent(
  row: MembershipVersion,
  event: { workosMembershipId?: string; workosUpdatedAt?: number },
  kind: "upsert" | "end" | "delete",
): boolean {
  const sameId =
    row.workosMembershipId !== undefined &&
    event.workosMembershipId !== undefined &&
    row.workosMembershipId === event.workosMembershipId;
  const differentId =
    row.workosMembershipId !== undefined &&
    event.workosMembershipId !== undefined &&
    row.workosMembershipId !== event.workosMembershipId;

  if (kind !== "delete" && row.workosMembershipDeleted === true && sameId) return true;
  if (kind === "delete" && differentId) return true;
  if (kind === "delete" && sameId) return false;
  return (
    row.workosUpdatedAt !== undefined &&
    event.workosUpdatedAt !== undefined &&
    event.workosUpdatedAt < row.workosUpdatedAt
  );
}

/**
 * Resolves a teammate an admin is about to change or remove. Another
 * company's member, an ended membership, and a deactivated account are all
 * `not_found`, so an admin cannot probe other companies by id.
 *
 * Passing `nextRole` means a role change; omitting it means removal. Admins
 * cannot do either to themselves. Keeping another admin is `claimAdminDrop`'s
 * job, not this function's.
 *
 * @throws `not_found` with resource `member`.
 * @throws `invalid_state` with reason `cannot_change_own_role` or
 * `cannot_remove_self`.
 */
export async function requireManageableMember(
  ctx: QueryCtx | MutationCtx,
  args: {
    membershipId: Id<"companyUsers">;
    companyId: Id<"companies">;
    actorMembershipId: Id<"companyUsers">;
    nextRole?: Infer<typeof companyRole>;
  },
): Promise<{ membership: Doc<"companyUsers">; user: Doc<"users"> }> {
  const membership = await ctx.db.get("companyUsers", args.membershipId);
  if (membership === null || membership.companyId !== args.companyId || !membership.isActive) {
    throw apiError("not_found", { resource: "member" });
  }
  const user = await ctx.db.get("users", membership.userId);
  if (user === null || !user.isActive) {
    throw apiError("not_found", { resource: "member" });
  }
  if (membership._id === args.actorMembershipId) {
    throw apiError("invalid_state", {
      reason: args.nextRole === undefined ? "cannot_remove_self" : "cannot_change_own_role",
    });
  }
  return { membership, user };
}
