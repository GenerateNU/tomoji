import { stream } from "convex-helpers/server/stream";
import type { PaginationOptions, PaginationResult, UserIdentity } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import { env } from "../_generated/server";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireIdentity } from "../lib/authz";
import { apiError } from "../lib/errors";
import { findOrgId } from "../lib/identity";
import { withRowsReadCap } from "../lib/pagination";
import { requireNonBlank } from "../lib/validation";
import schema from "../schema";
import type { companyRole } from "../schemas/companyUsers.schema";
import type { Infer } from "convex/values";
import { companyNameKey, getCompanyByWorkosId } from "./companies";
import { getCompanyUser, getCompanyUserByUserId, isStaleMembershipEvent } from "./companyUsers";
import { getCreatorByUserId, hasCreatorActivity } from "./creators";

export async function getUserByWorkosId(
  ctx: QueryCtx | MutationCtx,
  workosId: string,
): Promise<Doc<"users"> | null> {
  return await ctx.db
    .query("users")
    .withIndex("by_workosId", (q) => q.eq("workosId", workosId))
    .unique();
}

/** A directory row: the account, plus the company a company user belongs to. */
export type UserDirectoryRow = Doc<"users"> & {
  company?: { companyId: Id<"companies">; name: string; role: Infer<typeof companyRole> };
};

/** Matches a user against a lowercased search term across their name and email. */
function matchesUser(user: Doc<"users">, search: string): boolean {
  return [user.firstName, user.lastName, `${user.firstName} ${user.lastName}`, user.email].some(
    (field) => field.toLowerCase().includes(search),
  );
}

/** Joins the company a company user belongs to; every other role passes through. */
async function withCompany(ctx: QueryCtx, user: Doc<"users">): Promise<UserDirectoryRow> {
  if (user.role !== "company") return user;
  const membership = await getCompanyUserByUserId(ctx, user._id);
  if (membership === null) return user;
  const company = await ctx.db.get("companies", membership.companyId);
  if (company === null) return user;
  return {
    ...user,
    company: { companyId: company._id, name: company.name, role: membership.role },
  };
}

/**
 * Returns a paginated user page, excluding inactive accounts unless explicitly
 * included.
 *
 * Without `search` this paginates the index directly, so the cursor and
 * `isDone` mean exactly what they would for any other feed. With one, rows are
 * filtered while paginating, which caps the scan at the cost of short pages.
 */
export async function listUsers(
  ctx: QueryCtx,
  options: {
    role?: Doc<"users">["role"];
    includeInactive?: boolean;
    search?: string;
    paginationOpts: PaginationOptions;
  },
): Promise<PaginationResult<UserDirectoryRow>> {
  const { role, includeInactive, paginationOpts } = options;
  const search = options.search?.trim().toLowerCase();

  if (search === undefined || search === "") {
    const result = await usersQuery(ctx, role, includeInactive).paginate(paginationOpts);
    return {
      ...result,
      page: await Promise.all(result.page.map((user) => withCompany(ctx, user))),
    };
  }

  return await usersStream(ctx, role, includeInactive)
    .map(async (user) => (matchesUser(user, search) ? await withCompany(ctx, user) : null))
    .paginate(withRowsReadCap(paginationOpts));
}

function usersQuery(
  ctx: QueryCtx,
  role: Doc<"users">["role"] | undefined,
  includeInactive: boolean | undefined,
) {
  const users = ctx.db.query("users");
  if (includeInactive === true) {
    return role === undefined ? users : users.withIndex("by_role", (q) => q.eq("role", role));
  }
  return role === undefined
    ? users.withIndex("by_isActive", (q) => q.eq("isActive", true))
    : users.withIndex("by_role_and_isActive", (q) => q.eq("role", role).eq("isActive", true));
}

function usersStream(
  ctx: QueryCtx,
  role: Doc<"users">["role"] | undefined,
  includeInactive: boolean | undefined,
) {
  const users = stream(ctx.db, schema).query("users");
  if (includeInactive === true) {
    return role === undefined ? users : users.withIndex("by_role", (q) => q.eq("role", role));
  }
  return role === undefined
    ? users.withIndex("by_isActive", (q) => q.eq("isActive", true))
    : users.withIndex("by_role_and_isActive", (q) => q.eq("role", role).eq("isActive", true));
}

export type WorkosProfile = {
  workosId: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
};

/**
 * Splits a display name into WorkOS's two fields: the first word is the first
 * name and everything after it the last name, which is empty for one word.
 *
 * @throws `invalid_state` with reason `name_blank` or `name_too_long`.
 */
export function splitFullName(name: string): { firstName: string; lastName: string } {
  const [firstName, ...rest] = requireNonBlank(name, "name", 100).split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Returns another user who holds `email`, or null. Accounts WorkOS deleted and
 * duplicate-email rows release their email; operator-locked accounts keep it.
 */
export async function getEmailOwner(
  ctx: QueryCtx | MutationCtx,
  email: string,
  excludeUserId?: Id<"users">,
): Promise<Doc<"users"> | null> {
  for await (const user of ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", email))) {
    if (user._id === excludeUserId) continue;
    if (user.deactivatedReason === "deleted" || user.deactivatedReason === "duplicate_email") {
      continue;
    }
    return user;
  }
  return null;
}

/**
 * Syncs WorkOS identity fields without replacing a user's S3 profile-picture
 * reference. An email already held by another account never transfers: a new
 * user is inserted locked as `duplicate_email`, and an update keeps the old
 * email. Both log and return so the webhook is acknowledged.
 */
export async function upsertUser(ctx: MutationCtx, profile: WorkosProfile): Promise<Id<"users">> {
  const existing = await getUserByWorkosId(ctx, profile.workosId);
  const email = normalizeEmail(profile.email);
  const firstName = requireNonBlank(
    (profile.firstName === undefined ? existing?.firstName : profile.firstName)?.trim() ||
      profile.email,
    "firstName",
  );
  const lastName =
    profile.lastName === undefined ? (existing?.lastName ?? "") : (profile.lastName ?? "");

  if (existing === null) {
    const owner = await getEmailOwner(ctx, email);
    if (owner !== null) {
      const userId = await ctx.db.insert("users", {
        workosId: profile.workosId,
        firstName,
        lastName,
        email,
        role: "creator",
        isActive: false,
        deactivatedReason: "duplicate_email",
      });
      console.warn("duplicate email on user.created", {
        workosId: profile.workosId,
        userId,
        conflictingUserId: owner._id,
      });
      return userId;
    }

    const userId = await ctx.db.insert("users", {
      workosId: profile.workosId,
      firstName,
      lastName,
      email,
      role: "creator",
      isActive: true,
    });
    await ctx.db.insert("creators", { userId });
    return userId;
  }

  if (email !== existing.email) {
    const owner = await getEmailOwner(ctx, email, existing._id);
    if (owner !== null) {
      await ctx.db.patch("users", existing._id, { firstName, lastName });
      console.warn("duplicate email on user.updated", {
        workosId: profile.workosId,
        userId: existing._id,
        conflictingUserId: owner._id,
      });
      return existing._id;
    }
  }

  await ctx.db.patch("users", existing._id, {
    firstName,
    lastName,
    email,
  });
  return existing._id;
}

/**
 * Activates or deactivates an account. Only an operator can call this.
 *
 * Deactivating records `operator` as the reason, upgrading a `left_company` or
 * missing reason so a later rejoin cannot undo it. `deleted` and
 * `duplicate_email` are left as they are. Activating an active account is a
 * no-op; otherwise it clears the reason and creates the creator row a
 * duplicate-email account never got.
 *
 * @throws `not_found` if the user does not exist.
 * @throws `invalid_state` with `no_active_membership` when activating a company
 * user who has no active membership.
 * @throws `invalid_state` with `email_in_use` when activating a duplicate-email
 * account whose email another account still holds.
 */
export async function setUserActive(
  ctx: MutationCtx,
  userId: Id<"users">,
  isActive: boolean,
): Promise<Doc<"users">> {
  const user = await ctx.db.get("users", userId);
  if (user === null) throw apiError("not_found", { resource: "user" });

  if (!isActive) {
    if (user.isActive) {
      await ctx.db.patch("users", userId, {
        isActive: false,
        deactivatedReason: "operator",
      });
      return { ...user, isActive: false, deactivatedReason: "operator" };
    }
    if (user.deactivatedReason === undefined || user.deactivatedReason === "left_company") {
      await ctx.db.patch("users", userId, { deactivatedReason: "operator" });
      return { ...user, deactivatedReason: "operator" };
    }
    return user;
  }

  if (user.isActive) return user;

  if (user.role === "company" && (await getCompanyUserByUserId(ctx, userId)) === null) {
    throw apiError("invalid_state", { reason: "no_active_membership" });
  }
  if (
    user.deactivatedReason === "duplicate_email" &&
    (await getEmailOwner(ctx, user.email, userId)) !== null
  ) {
    throw apiError("invalid_state", { reason: "email_in_use" });
  }

  await ctx.db.patch("users", userId, {
    isActive: true,
    deactivatedReason: undefined,
  });
  if (user.role === "creator" && (await getCreatorByUserId(ctx, userId)) === null) {
    await ctx.db.insert("creators", { userId });
  }
  const updated = await ctx.db.get("users", userId);
  if (updated === null) throw apiError("not_found", { resource: "user" });
  return updated;
}

export async function deactivateUser(ctx: MutationCtx, workosId: string): Promise<void> {
  const user = await getUserByWorkosId(ctx, workosId);
  if (user !== null) {
    await ctx.db.patch("users", user._id, {
      isActive: false,
      deactivatedReason: "deleted",
    });
  }
}

export type MembershipEvent = {
  workosUserId: string;
  organizationId: string;
  organizationName?: string;
  role: Infer<typeof companyRole>;
  /** Which WorkOS membership this is, and its `updatedAt` in ms, for ordering. */
  workosMembershipId?: string;
  workosUpdatedAt?: number;
};

/** The ordering fields an event carries, as a row patch. Absent ones leave the row's alone. */
function membershipVersionFields(event: { workosMembershipId?: string; workosUpdatedAt?: number }) {
  return {
    ...(event.workosMembershipId !== undefined && {
      workosMembershipId: event.workosMembershipId,
      workosMembershipDeleted: undefined,
    }),
    ...(event.workosUpdatedAt !== undefined && { workosUpdatedAt: event.workosUpdatedAt }),
  };
}

/**
 * Routes a membership event by status. WorkOS deactivates a membership by
 * flipping it to `inactive` rather than deleting it, so no `deleted` event
 * fires — without this, deprovisioned users keep company access.
 */
export async function syncMembership(
  ctx: MutationCtx,
  event: MembershipEvent & { status: string },
): Promise<void> {
  if (event.status !== "active") {
    await removeMembership(ctx, {
      workosUserId: event.workosUserId,
      organizationId: event.organizationId,
      workosMembershipId: event.workosMembershipId,
      workosUpdatedAt: event.workosUpdatedAt,
      deleted: false,
    });
    return;
  }
  await applyMembership(ctx, event);
}

/** Whether a WorkOS organization is the Tomoji staff org rather than a customer. */
export function isOperatorOrg(organizationId: string): boolean {
  const operatorOrgId = env.WORKOS_OPERATOR_ORG_ID;
  return operatorOrgId !== undefined && operatorOrgId === organizationId;
}

/**
 * The staff organization, for inviting into it. Membership of it is what
 * `applyMembership` turns into the operator role.
 *
 * @throws `misconfigured` if the deployment names no operator organization,
 * which would otherwise send the invitation to no organization at all and
 * quietly create a creator.
 */
export function requireOperatorOrgId(): string {
  const operatorOrgId = env.WORKOS_OPERATOR_ORG_ID;
  if (operatorOrgId === undefined || operatorOrgId === "") throw apiError("misconfigured");
  return operatorOrgId;
}

export async function applyMembership(ctx: MutationCtx, event: MembershipEvent): Promise<void> {
  const user = await getUserByWorkosId(ctx, event.workosUserId);
  if (user === null) {
    throw apiError("not_synced", { workosUserId: event.workosUserId });
  }

  // Tomoji staff get the operator role and no company of their own.
  if (isOperatorOrg(event.organizationId)) {
    await makeOperator(ctx, user);
    return;
  }

  // An operator belongs to no customer company: recording the membership would
  // list Tomoji staff among a customer's own people. Leaving the staff org is
  // the one exit, and it is the reason that says so, not inactivity alone — a
  // locked or deleted operator is inactive too, and letting those through would
  // turn an organization invite into a way to drop the role and the lock with it.
  const leftStaffOrg = !user.isActive && user.deactivatedReason === "left_company";
  if (user.role === "operator" && !leftStaffOrg) {
    console.warn("ignoring company membership for an operator", {
      workosId: event.workosUserId,
      userId: user._id,
      organizationId: event.organizationId,
    });
    return;
  }

  const existingCompany = await getCompanyByWorkosId(ctx, event.organizationId);
  if (existingCompany === null && event.organizationName === undefined) {
    console.warn("ignoring membership for an unknown organization", {
      workosId: event.workosUserId,
      userId: user._id,
      organizationId: event.organizationId,
    });
    return;
  }

  // An event older than what the row records must change nothing, so this runs
  // before any check that could throw or reactivate the account.
  if (existingCompany !== null) {
    const recorded = await getCompanyUser(ctx, user._id, existingCompany._id);
    if (recorded !== null && isStaleMembershipEvent(recorded, event, "upsert")) return;
  }

  const membership = await getCompanyUserByUserId(ctx, user._id);
  if (membership !== null && membership.companyId !== existingCompany?._id) {
    throw apiError("conflict", { reason: "already_in_company" });
  }

  // Linked X, application, or assignment data must not be converted away:
  // those rows are creator-scoped and would be stranded. A former operator
  // reaches this too, because promotion leaves their creator row in place.
  if (user.role !== "company" && membership === null) {
    const creator = await getCreatorByUserId(ctx, user._id);
    if (creator !== null && (await hasCreatorActivity(ctx, creator._id))) {
      console.warn("refusing to convert creator with activity to company", {
        workosId: event.workosUserId,
        userId: user._id,
        creatorId: creator._id,
        organizationId: event.organizationId,
      });
      return;
    }
  }

  const companyId =
    existingCompany?._id ??
    (await ctx.db.insert("companies", {
      workosId: event.organizationId,
      name: event.organizationName!,
      nameKey: companyNameKey(event.organizationName!),
      isActive: true,
    }));

  // A prior membership at this same company is reopened rather than duplicated.
  const prior = membership ?? (await getCompanyUser(ctx, user._id, companyId));
  if (prior === null) {
    await ctx.db.insert("companyUsers", {
      userId: user._id,
      companyId,
      role: event.role,
      isActive: true,
      ...membershipVersionFields(event),
    });
  } else {
    await ctx.db.patch("companyUsers", prior._id, {
      role: event.role,
      isActive: true,
      ...membershipVersionFields(event),
    });
  }

  // Whoever reaches here is a member of this company now, so the account role
  // follows. A former operator must not keep `operator` through the
  // reactivation below, which would hand back every company.
  if (user.role !== "company") {
    await ctx.db.patch("users", user._id, { role: "company" });
  }
  // Joining a company undoes only the deactivation that leaving one applied.
  if (!user.isActive && user.deactivatedReason === "left_company") {
    await ctx.db.patch("users", user._id, {
      isActive: true,
      deactivatedReason: undefined,
    });
  }
}

/**
 * Promotes a user to operator. They keep any creator row they already had; it
 * is simply unreachable while their role is `operator`.
 */
async function makeOperator(ctx: MutationCtx, user: Doc<"users">): Promise<void> {
  const patch: Partial<Doc<"users">> = {};
  if (user.role !== "operator") patch.role = "operator";
  if (!user.isActive && user.deactivatedReason === "left_company") {
    patch.isActive = true;
    patch.deactivatedReason = undefined;
  }
  if (Object.keys(patch).length > 0) await ctx.db.patch("users", user._id, patch);
}

/**
 * Deactivates a user WorkOS removed from their company. `deleted` says WorkOS
 * deleted the membership, as opposed to marking it inactive; a deleted one can
 * never be reopened, so the row records it. An event older than the row's
 * record is skipped (see `isStaleMembershipEvent`). The membership row
 * stays: `campaigns.createdBy`, `opportunities.createdBy`,
 * `submissions.reviewedBy`, and `assignments.productAccessDeliveredBy` all
 * point at it, so deleting it would orphan that history.
 *
 * `requireUser` already refuses an inactive account, so this is the whole
 * lockout. Reactivating is an operator action.
 */
export async function removeMembership(
  ctx: MutationCtx,
  event: {
    workosUserId: string;
    organizationId: string;
    workosMembershipId?: string;
    workosUpdatedAt?: number;
    deleted?: boolean;
  },
): Promise<void> {
  const user = await getUserByWorkosId(ctx, event.workosUserId);
  // Leaving the staff org revokes operator access the same way leaving a
  // company revokes company access. The role stays, so an operator can restore
  // them; joining a customer company instead converts them there.
  if (isOperatorOrg(event.organizationId)) {
    if (user !== null && user.isActive) {
      await ctx.db.patch("users", user._id, {
        isActive: false,
        deactivatedReason: "left_company",
      });
    }
    return;
  }
  const company = await getCompanyByWorkosId(ctx, event.organizationId);
  if (user === null || company === null) return;

  const membership = await getCompanyUser(ctx, user._id, company._id);
  if (membership === null) return;
  const deleted = event.deleted === true;
  if (isStaleMembershipEvent(membership, event, deleted ? "delete" : "end")) return;

  // Records the event's membership id and version. The id is the latest applied
  // event's, while the timestamp is the newest seen, so the two can come from
  // different events. A deleted id is marked so a late upsert for it is
  // rejected; a different, non-deleted id clears the mark.
  const idChanged =
    event.workosMembershipId !== undefined &&
    event.workosMembershipId !== membership.workosMembershipId;
  const updatedAt = Math.max(membership.workosUpdatedAt ?? 0, event.workosUpdatedAt ?? 0);
  const version: Partial<
    Pick<Doc<"companyUsers">, "workosMembershipId" | "workosUpdatedAt" | "workosMembershipDeleted">
  > = {};
  if (event.workosMembershipId !== undefined) version.workosMembershipId = event.workosMembershipId;
  if (updatedAt > 0) version.workosUpdatedAt = updatedAt;
  if (deleted) version.workosMembershipDeleted = true;
  else if (idChanged) version.workosMembershipDeleted = undefined;

  if (!membership.isActive) {
    // Already ended as inactive; only the version and deleted mark can be new.
    await ctx.db.patch("companyUsers", membership._id, version);
    return;
  }

  await ctx.db.patch("companyUsers", membership._id, { isActive: false, ...version });
  if (user.isActive) {
    await ctx.db.patch("users", user._id, {
      isActive: false,
      deactivatedReason: "left_company",
    });
  }
}

export async function requireUser(
  ctx: QueryCtx | MutationCtx,
): Promise<{ identity: UserIdentity; user: Doc<"users"> }> {
  const identity = await requireIdentity(ctx);
  const user = await getUserByWorkosId(ctx, identity.subject);

  if (user === null) {
    throw apiError("not_synced");
  }
  if (!user.isActive) {
    throw apiError("account_deactivated");
  }
  return { identity, user };
}

export async function requireRole(
  ctx: QueryCtx | MutationCtx,
  role: Doc<"users">["role"],
): Promise<{
  identity: UserIdentity;
  user: Doc<"users">;
  orgId: string | null;
}> {
  const { identity, user } = await requireUser(ctx);

  if (user.role !== role) {
    throw apiError("forbidden", { requiredRole: role });
  }
  return { identity, user, orgId: findOrgId(identity) };
}

/** Returns the caller's creator ID, or throws if their creator row is missing. */
export async function requireCallerCreatorId(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
): Promise<Id<"creators">> {
  const creator = await getCreatorByUserId(ctx, user._id);
  if (creator === null) {
    throw apiError("not_found", { resource: "creator" });
  }
  return creator._id;
}
