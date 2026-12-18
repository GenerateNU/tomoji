import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  companyAdminAction,
  companyAdminQuery,
  operatorAction,
  operatorQuery,
} from "./lib/functions";
import { apiError, type ApiErrorData } from "./lib/errors";
import { isEmailAddress, requireNonBlank } from "./lib/validation";
import {
  createWorkosOrganization,
  resendWorkosInvite,
  revokeInvite,
  sendInvite,
  workosInviteState,
} from "./lib/workos";
import { createCompany, requireCompany } from "./models/companies";
import { getCompanyUser } from "./models/companyUsers";
import {
  invitationFrom,
  listCompanyInvites,
  listInvitesByKind,
  refreshInvite,
  replaceInvite,
  requireRevocableInvite,
  closeInvite,
} from "./models/invites";
import { getEmailOwner, isOperatorOrg, normalizeEmail, requireOperatorOrgId } from "./models/users";
import schema from "./schema";
import { companyRole } from "./schemas/companyUsers.schema";
import { inviteKind } from "./schemas/invites.schema";

/**
 * Invites someone to join as a creator. No organization, so accepting makes a
 * plain creator account.
 *
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 */
export const inviteCreator = operatorAction({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendInvite({ email: requireNonBlank(args.email, "email") });
    return null;
  },
});

/**
 * Invites someone to join as a Tomoji operator. The invitation goes to the
 * staff organization, and the `organization_membership.created` webhook is
 * what gives them the operator role once they accept.
 *
 * @throws `misconfigured` if the deployment names no operator organization.
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 */
export const inviteOperator = operatorAction({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendInvite({
      email: requireNonBlank(args.email, "email"),
      organizationId: requireOperatorOrgId(),
    });
    return null;
  },
});

/**
 * Creates a company and invites its first admin. The WorkOS organization is
 * made here, and the `companies` row is written before the invite is sent so
 * the `invitation.created` webhook can attribute it to the company.
 *
 * Not safe to retry: a second call makes a second organization and company.
 * When the invite is the part that failed, the error carries the `companyId`
 * that was created, so the caller can finish with `inviteCompanyUser`.
 *
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 */
export const inviteCompany = operatorAction({
  args: { companyName: v.string(), email: v.string() },
  returns: v.id("companies"),
  handler: async (ctx, args): Promise<Id<"companies">> => {
    const name = requireNonBlank(args.companyName, "company_name");
    const email = requireNonBlank(args.email, "email");
    const organizationId = await createWorkosOrganization(name);
    const companyId: Id<"companies"> = await ctx.runMutation(internal.invites.registerCompany, {
      workosId: organizationId,
      name,
    });
    try {
      await sendInvite({ email, organizationId, roleSlug: "admin" });
    } catch (error) {
      throw withCompanyId(error, companyId);
    }
    return companyId;
  },
});

/** Re-throws a `sendInvite` failure with the company that was already created. */
function withCompanyId(error: unknown, companyId: Id<"companies">): unknown {
  if (!(error instanceof ConvexError)) return error;
  const data = error.data as ApiErrorData;
  return apiError(data.code, { ...data, companyId, companyCreated: true });
}

/**
 * Invites someone into a company that already exists. This is how an operator
 * recovers a company with no admin left to invite anyone.
 *
 * @throws `not_found` if the company does not exist.
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 */
export const inviteCompanyUser = operatorAction({
  args: { companyId: v.id("companies"), email: v.string(), role: companyRole },
  returns: v.null(),
  handler: async (ctx, args) => {
    const organizationId: string = await ctx.runQuery(internal.invites.companyOrgId, {
      companyId: args.companyId,
    });
    await sendInvite({
      email: requireNonBlank(args.email, "email"),
      organizationId,
      roleSlug: args.role,
    });
    return null;
  },
});

/**
 * Invites a teammate into the caller's own company. Only admins may invite,
 * and they choose whether the teammate joins as an admin or a member.
 *
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 */
export const inviteTeammate = companyAdminAction({
  args: { email: v.string(), role: companyRole },
  returns: v.null(),
  handler: async (ctx, args) => {
    const email = normalizeEmail(requireNonBlank(args.email, "email"));
    const [taken]: RegisteredEmail[] = await ctx.runQuery(internal.invites.registeredEmails, {
      emails: [email],
      companyId: ctx.membership.companyId,
    });
    if (taken !== undefined) throw apiError("conflict", { reason: taken.result });
    await sendInvite({ email, organizationId: ctx.orgId, roleSlug: args.role });
    return null;
  },
});

const registeredResult = v.union(v.literal("already_in_company"), v.literal("already_registered"));
type RegisteredEmail = { email: string; result: Infer<typeof registeredResult> };

/**
 * The addresses that already belong to an account: a creator, an operator, or
 * anyone in any company, this one included. WorkOS would happily invite them
 * into another organization, but one email is one account here, so teammate
 * invites refuse them first. Someone active in `companyId` is
 * `already_in_company`, so the inviter can be told they're already on the team;
 * everyone else (creators, operators, other companies, former teammates) is
 * `already_registered`. Deleted accounts release their email, as in
 * `getEmailOwner`.
 */
export const registeredEmails = internalQuery({
  args: { emails: v.array(v.string()), companyId: v.id("companies") },
  returns: v.array(v.object({ email: v.string(), result: registeredResult })),
  handler: async (ctx, args) => {
    const registered: RegisteredEmail[] = [];
    for (const email of args.emails) {
      const owner = await getEmailOwner(ctx, email);
      if (owner === null) continue;
      const membership = await getCompanyUser(ctx, owner._id, args.companyId);
      const inCompany = owner.isActive && membership !== null && membership.isActive;
      registered.push({ email, result: inCompany ? "already_in_company" : "already_registered" });
    }
    return registered;
  },
});

/** The most addresses `inviteTeammates` accepts in one call. */
const MAX_TEAMMATE_INVITES = 20;

const inviteOutcome = v.union(
  v.literal("sent"),
  v.literal("invite_already_pending"),
  v.literal("already_in_company"),
  v.literal("already_registered"),
  v.literal("invalid_email"),
  v.literal("failed"),
);

/**
 * Invites several teammates into the caller's company at once, all with the
 * same role. Addresses are trimmed, lowercased, and de-duplicated, and each
 * gets its own outcome, in input order, so one bad address does not stop the
 * rest. A deployment without a WorkOS key fails the whole call.
 *
 * Safe to retry: addresses already invited come back as `invite_already_pending`.
 *
 * @throws `invalid_state` with reason `no_invites` or `too_many_invites`.
 */
export const inviteTeammates = companyAdminAction({
  args: { emails: v.array(v.string()), role: companyRole },
  returns: v.array(v.object({ email: v.string(), result: inviteOutcome })),
  handler: async (ctx, args) => {
    const emails = [...new Set(args.emails.map(normalizeEmail))];
    if (emails.length === 0) throw apiError("invalid_state", { reason: "no_invites" });
    if (emails.length > MAX_TEAMMATE_INVITES) {
      throw apiError("invalid_state", { reason: "too_many_invites" });
    }

    const taken: RegisteredEmail[] = await ctx.runQuery(internal.invites.registeredEmails, {
      emails: emails.filter(isEmailAddress),
      companyId: ctx.membership.companyId,
    });
    const registered = new Map(taken.map(({ email, result }) => [email, result]));

    const results: { email: string; result: Infer<typeof inviteOutcome> }[] = [];
    for (const email of emails) {
      if (!isEmailAddress(email)) {
        results.push({ email, result: "invalid_email" });
        continue;
      }
      const refusal = registered.get(email);
      if (refusal !== undefined) {
        results.push({ email, result: refusal });
        continue;
      }
      try {
        await sendInvite({ email, organizationId: ctx.orgId, roleSlug: args.role });
        results.push({ email, result: "sent" });
      } catch (error) {
        results.push({ email, result: outcomeOf(error) });
      }
    }
    return results;
  },
});

/** Maps a failed `sendInvite` to an outcome; a misconfigured deployment aborts instead. */
function outcomeOf(error: unknown): "invite_already_pending" | "already_registered" | "failed" {
  if (error instanceof ConvexError) {
    const data = error.data as ApiErrorData;
    if (data.code === "misconfigured") throw error;
    if (data.code === "conflict") {
      if (data.reason === "invite_already_pending") return "invite_already_pending";
      if (data.reason === "already_registered") return "already_registered";
    }
  }
  return "failed";
}

/** The caller's company's outstanding invitations, newest first. */
export const listMine = companyAdminQuery({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(schema.doc("invites")),
  handler: async (ctx, args) => {
    return await listCompanyInvites(ctx, ctx.membership.companyId, args.paginationOpts);
  },
});

/** A pending invitation, with the company a companyUser invite joins. */
const inviteDirectoryRow = schema.doc("invites").extend({
  company: v.optional(v.object({ companyId: v.id("companies"), name: v.string() })),
});

/** Outstanding invitations of one kind, newest first. Operator-only. */
export const list = operatorQuery({
  args: { kind: inviteKind, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(inviteDirectoryRow),
  handler: async (ctx, args) => {
    return await listInvitesByKind(ctx, args.kind, args.paginationOpts);
  },
});

/**
 * Cancels one of the caller's company's invitations. The row clears when WorkOS
 * confirms with `invitation.revoked`. If WorkOS no longer has the invitation
 * pending (expired, accepted, or gone), no webhook will come, so the row is
 * closed here.
 *
 * @throws `not_found` if the invitation is missing or belongs to another company.
 * @throws `upstream_failure` if WorkOS refuses a pending invitation or fails.
 */
export const revokeMine = companyAdminAction({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const invite: Doc<"invites"> = await ctx.runQuery(internal.invites.manageableInvite, {
      inviteId: args.inviteId,
      companyId: ctx.membership.companyId,
    });
    if ((await revokeInvite(invite.workosId)) === "gone") {
      await ctx.runMutation(internal.invites.applyClose, { workosId: invite.workosId });
    }
    return null;
  },
});

/**
 * Re-sends one of the caller's company's invitations, which emails the
 * recipient again and extends the expiry. The row takes the expiry WorkOS
 * returns; the `invitation.resent` webhook repeats the write harmlessly.
 *
 * WorkOS will not resend an expired invitation, so that one is replaced: a new
 * invitation to the same email, organization, and role is sent and the row is
 * swapped for it without waiting for the webhook. The same one-email-one-account
 * check as `inviteTeammate` applies first, and the old row is kept if it fails.
 * Returns `"resent"` or `"reissued"`.
 *
 * Each call emails the recipient again.
 *
 * @throws `not_found` if the invitation is missing, belongs to another company,
 * or WorkOS no longer has it (the row is closed in that case).
 * @throws `invalid_state` with reason `invite_not_resendable` if WorkOS refuses
 * a still-pending invitation.
 * @throws `conflict` if the email already has an account, or a newer invitation
 * is already pending (the old row is closed in that case).
 * @throws `upstream_failure` for any other WorkOS failure.
 */
export const resendMine = companyAdminAction({
  args: { inviteId: v.id("invites") },
  returns: v.union(v.literal("resent"), v.literal("reissued")),
  handler: async (ctx, args): Promise<"resent" | "reissued"> => {
    const invite: Doc<"invites"> = await ctx.runQuery(internal.invites.manageableInvite, {
      inviteId: args.inviteId,
      companyId: ctx.membership.companyId,
    });
    const workosId = invite.workosId;
    try {
      const invitation = invitationFrom(await resendWorkosInvite(workosId));
      await ctx.runMutation(internal.invites.applyResend, {
        workosId: invitation.workosId,
        email: invitation.email,
        expiresAt: invitation.expiresAt,
      });
      return "resent";
    } catch (error) {
      if (!isResendRefusal(error)) throw error;
    }

    const state = await workosInviteState(workosId);
    if (state === "pending") throw apiError("invalid_state", { reason: "invite_not_resendable" });
    if (state !== "expired") {
      await ctx.runMutation(internal.invites.applyClose, { workosId });
      throw apiError("not_found", { resource: "invite" });
    }

    const [taken]: RegisteredEmail[] = await ctx.runQuery(internal.invites.registeredEmails, {
      emails: [normalizeEmail(invite.email)],
      companyId: ctx.membership.companyId,
    });
    if (taken !== undefined) throw apiError("conflict", { reason: taken.result });

    let sent;
    try {
      sent = await sendInvite({
        email: invite.email,
        organizationId: ctx.orgId,
        roleSlug: invite.role ?? "member",
      });
    } catch (error) {
      if (isConflictReason(error, "invite_already_pending")) {
        await ctx.runMutation(internal.invites.applyClose, { workosId });
      }
      throw error;
    }
    const replacement = invitationFrom(sent);
    await ctx.runMutation(internal.invites.applyReissue, {
      oldWorkosId: workosId,
      workosId: replacement.workosId,
      email: replacement.email,
      organizationId: replacement.organizationId,
      roleSlug: replacement.roleSlug,
      expiresAt: replacement.expiresAt,
    });
    return "reissued";
  },
});

/** Whether `resendWorkosInvite` said the invitation cannot be resent or is gone. */
function isResendRefusal(error: unknown): boolean {
  if (!(error instanceof ConvexError)) return false;
  const data = error.data as ApiErrorData;
  return (
    data.code === "not_found" ||
    (data.code === "invalid_state" && data.reason === "invite_not_resendable")
  );
}

function isConflictReason(error: unknown, reason: string): boolean {
  if (!(error instanceof ConvexError)) return false;
  const data = error.data as ApiErrorData;
  return data.code === "conflict" && data.reason === reason;
}

/**
 * Cancels any invitation. Operator-only. Closes the row directly when WorkOS no
 * longer has the invitation pending, as `revokeMine` does.
 *
 * @throws `not_found` if the invitation does not exist.
 * @throws `upstream_failure` if WorkOS refuses a pending invitation or fails.
 */
export const revoke = operatorAction({
  args: { inviteId: v.id("invites") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const invite: Doc<"invites"> = await ctx.runQuery(internal.invites.manageableInvite, {
      inviteId: args.inviteId,
      companyId: null,
    });
    if ((await revokeInvite(invite.workosId)) === "gone") {
      await ctx.runMutation(internal.invites.applyClose, { workosId: invite.workosId });
    }
    return null;
  },
});

/** Records the company before its WorkOS organization has any members. */
export const registerCompany = internalMutation({
  args: { workosId: v.string(), name: v.string() },
  returns: v.id("companies"),
  handler: async (ctx, args) => {
    return await createCompany(ctx, args);
  },
});

/** The WorkOS organization to invite into. */
export const companyOrgId = internalQuery({
  args: { companyId: v.id("companies") },
  returns: v.string(),
  handler: async (ctx, args) => {
    return (await requireCompany(ctx, args.companyId)).workosId;
  },
});

/** The invite row, once the caller is allowed to revoke or resend it. */
export const manageableInvite = internalQuery({
  args: { inviteId: v.id("invites"), companyId: v.union(v.id("companies"), v.null()) },
  returns: schema.doc("invites"),
  handler: async (ctx, args) => {
    return await requireRevocableInvite(ctx, args.inviteId, args.companyId);
  },
});

/** Writes the expiry WorkOS returned after a resend. */
export const applyResend = internalMutation({
  args: { workosId: v.string(), email: v.string(), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await refreshInvite(ctx, args);
    return null;
  },
});

/** Drops a row whose invitation WorkOS no longer holds, so no webhook will clear it. */
export const applyClose = internalMutation({
  args: { workosId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await closeInvite(ctx, args.workosId);
    return null;
  },
});

/** Swaps an expired invitation's row for the one that replaced it. */
export const applyReissue = internalMutation({
  args: {
    oldWorkosId: v.string(),
    workosId: v.string(),
    email: v.string(),
    organizationId: v.optional(v.string()),
    roleSlug: v.optional(v.string()),
    expiresAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { oldWorkosId, ...event }) => {
    await replaceInvite(
      ctx,
      oldWorkosId,
      event,
      event.organizationId !== undefined && isOperatorOrg(event.organizationId),
    );
    return null;
  },
});
