"use node";

import { WorkOS, type Invitation } from "@workos-inc/node";
import type { Infer } from "convex/values";
import { env } from "../_generated/server";
import { apiError } from "./errors";
import type { companyRole } from "../schemas/companyUsers.schema";

/**
 * How long an invitation stays valid. Not configurable per call: nobody
 * sending one should have to think about it.
 */
export const INVITE_EXPIRES_IN_DAYS = 7;

/**
 * The WorkOS client, for actions only. `"use node"` keeps it out of queries
 * and mutations, which cannot make network calls.
 *
 * @throws `misconfigured` if the deployment has no API key.
 */
export function workosClient(): WorkOS {
  const apiKey = env.WORKOS_API_KEY;
  if (!apiKey) throw apiError("misconfigured", { reason: "workos_api_key_missing" });
  return new WorkOS(apiKey);
}

/**
 * Why WorkOS refused to invite an address. `email_already_invited` means an
 * invitation is still pending; `user_already_exists` means they already have an
 * account, which happens once someone has accepted an earlier invite.
 */
const DUPLICATE_REASONS: Record<string, string | undefined> = {
  email_already_invited: "invite_already_pending",
  user_already_exists: "already_registered",
};

export type SendInvite = {
  email: string;
  organizationId?: string;
  roleSlug?: string;
};

/**
 * Sends one invitation and returns it. The `invitation.created` webhook records
 * it, so this deliberately writes nothing itself; callers that need the row
 * sooner write it through with the returned invitation.
 *
 * @throws `conflict` if WorkOS already has a pending invitation for the email.
 * @throws `upstream_failure` if WorkOS rejects the request for any other reason.
 */
export async function sendInvite(invite: SendInvite): Promise<Invitation> {
  // Built outside the try so a misconfigured deployment is not reported as a
  // WorkOS outage.
  const client = workosClient();
  try {
    return await client.userManagement.sendInvitation({
      email: invite.email,
      organizationId: invite.organizationId,
      roleSlug: invite.roleSlug,
      expiresInDays: INVITE_EXPIRES_IN_DAYS,
    });
  } catch (error) {
    // WorkOS reports both of these as a 400 carrying a code, not as a 409.
    const reason = DUPLICATE_REASONS[(error as { code?: string } | null)?.code ?? ""];
    if (reason !== undefined) throw apiError("conflict", { reason });
    throw apiError("upstream_failure", { reason: "workos_invite_failed" });
  }
}

/** Creates the WorkOS organization a new company signs in through. */
export async function createWorkosOrganization(name: string): Promise<string> {
  const client = workosClient();
  try {
    const organization = await client.organizations.createOrganization({ name });
    return organization.id;
  } catch {
    throw apiError("upstream_failure", { reason: "workos_organization_failed" });
  }
}

export async function addWorkosOrganizationMember(
  organizationId: string,
  workosUserId: string,
  roleSlug: Infer<typeof companyRole>,
): Promise<void> {
  const client = workosClient();
  try {
    await client.userManagement.createOrganizationMembership({
      organizationId,
      userId: workosUserId,
      roleSlug,
    });
  } catch {
    throw apiError("upstream_failure", { reason: "workos_membership_failed" });
  }
}

/**
 * Cancels an invitation. `"revoked"` means WorkOS accepted it and the
 * `invitation.revoked` webhook will clear the row. `"gone"` means WorkOS no
 * longer has a pending invitation (expired, accepted, already revoked, or
 * missing), so no webhook is coming and the caller must close the row itself.
 *
 * @throws `upstream_failure` if WorkOS refuses a pending invitation or fails.
 */
export async function revokeInvite(workosInvitationId: string): Promise<"revoked" | "gone"> {
  const client = workosClient();
  try {
    await client.userManagement.revokeInvitation(workosInvitationId);
    return "revoked";
  } catch (error) {
    const status = statusOf(error);
    if (status === 404) return "gone";
    if (isRefusalStatus(status) && (await workosInviteState(workosInvitationId)) !== "pending") {
      return "gone";
    }
    throw apiError("upstream_failure", {
      reason: "workos_revoke_failed",
      upstreamStatus: status ?? null,
    });
  }
}

/**
 * The state WorkOS holds for an invitation, or `"missing"` if it has none.
 *
 * @throws `upstream_failure` if the lookup itself fails.
 */
export async function workosInviteState(
  workosInvitationId: string,
): Promise<Invitation["state"] | "missing"> {
  const client = workosClient();
  try {
    return (await client.userManagement.getInvitation(workosInvitationId)).state;
  } catch (error) {
    const status = statusOf(error);
    if (status === 404) return "missing";
    throw apiError("upstream_failure", {
      reason: "workos_invite_lookup_failed",
      upstreamStatus: status ?? null,
    });
  }
}

/** The HTTP status the SDK attaches to the errors it throws, if any. */
function statusOf(error: unknown): number | undefined {
  return (error as { status?: number } | null)?.status;
}

/**
 * Whether WorkOS definitely refused a request (a 4xx other than 408), so
 * nothing changed. A timeout (408), a 5xx, a network error, or no status at all
 * leaves the outcome unknown.
 */
export function isDefiniteWorkosRefusal(error: unknown): boolean {
  const status = (error as { data?: { upstreamStatus?: unknown } } | null)?.data?.upstreamStatus;
  return typeof status === "number" && isRefusalStatus(status);
}

/** Whether an HTTP status is a definite refusal: a 4xx other than 408. */
export function isRefusalStatus(status: number | undefined): boolean {
  return status !== undefined && status >= 400 && status < 500 && status !== 408;
}

/** Changes a user's name in WorkOS and returns the profile WorkOS now holds. */
export async function updateWorkosUser(
  workosUserId: string,
  names: { firstName: string; lastName: string },
) {
  const client = workosClient();
  try {
    return await client.userManagement.updateUser({ userId: workosUserId, ...names });
  } catch {
    throw apiError("upstream_failure", { reason: "workos_user_update_failed" });
  }
}

/** Deletes a user in WorkOS. A user WorkOS no longer has counts as deleted. */
export async function deleteWorkosUser(workosUserId: string): Promise<void> {
  const client = workosClient();
  try {
    await client.userManagement.deleteUser(workosUserId);
  } catch (error) {
    if (statusOf(error) === 404) return;
    throw apiError("upstream_failure", {
      reason: "workos_user_delete_failed",
      upstreamStatus: statusOf(error) ?? null,
    });
  }
}

/**
 * The id of a user's active membership in an organization, or null. The id we
 * store on `companyUsers` is for ordering only, so every change to a membership
 * still looks up the current one first.
 */
export async function findWorkosMembershipId(
  organizationId: string,
  workosUserId: string,
): Promise<string | null> {
  const client = workosClient();
  try {
    const memberships = await client.userManagement.listOrganizationMemberships({
      organizationId,
      userId: workosUserId,
      statuses: ["active"],
    });
    return memberships.data[0]?.id ?? null;
  } catch {
    throw apiError("upstream_failure", { reason: "workos_membership_failed" });
  }
}

/** Changes a membership's role and returns the membership WorkOS now holds. */
export async function updateWorkosMembershipRole(
  membershipId: string,
  roleSlug: Infer<typeof companyRole>,
) {
  const client = workosClient();
  try {
    return await client.userManagement.updateOrganizationMembership(membershipId, { roleSlug });
  } catch (error) {
    throw apiError("upstream_failure", {
      reason: "workos_membership_failed",
      upstreamStatus: statusOf(error) ?? null,
    });
  }
}

/** Ends a membership in WorkOS. A membership WorkOS no longer has counts as removed. */
export async function removeWorkosMembership(membershipId: string): Promise<void> {
  const client = workosClient();
  try {
    await client.userManagement.deleteOrganizationMembership(membershipId);
  } catch (error) {
    if (statusOf(error) === 404) return;
    throw apiError("upstream_failure", {
      reason: "workos_membership_failed",
      upstreamStatus: statusOf(error) ?? null,
    });
  }
}

/**
 * Re-sends a pending invitation and returns it with its new expiry. WorkOS
 * refuses invitations that were already accepted, revoked, or expired with a
 * 400 or 422; the exact code is not documented, so both mean the same here.
 *
 * @throws `not_found` if WorkOS no longer has the invitation.
 * @throws `invalid_state` with reason `invite_not_resendable`.
 */
export async function resendWorkosInvite(workosInvitationId: string) {
  const client = workosClient();
  try {
    return await client.userManagement.resendInvitation(workosInvitationId);
  } catch (error) {
    const status = statusOf(error);
    if (status === 404) throw apiError("not_found", { resource: "invite" });
    if (status === 400 || status === 422) {
      throw apiError("invalid_state", { reason: "invite_not_resendable" });
    }
    throw apiError("upstream_failure", { reason: "workos_resend_failed" });
  }
}
