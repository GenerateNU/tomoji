import type { UserIdentity } from "convex/server";
import type { Infer } from "convex/values";
import { apiError } from "./errors";
import type { companyRole } from "../schemas/companyUsers.schema";

export function findOrgId(identity: UserIdentity): string | null {
  const orgId = identity.org_id;
  return typeof orgId === "string" && orgId.length > 0 ? orgId : null;
}

/**
 * Maps a WorkOS role slug to our company role. The configured slugs are exactly
 * `admin` and `member`; anything else means someone added a role in WorkOS that
 * this app does not understand, so fail rather than silently demote them.
 *
 * @throws `misconfigured` with reason `unknown_company_role`.
 */
export function toCompanyRole(slug: unknown): Infer<typeof companyRole> {
  if (slug === "admin" || slug === "member") return slug;
  throw apiError("misconfigured", { reason: "unknown_company_role" });
}

/**
 * What a WorkOS organization membership carries, whether it arrives in a
 * webhook or as an API response. There is deliberately no organization name:
 * WorkOS does not send one, and claiming otherwise is how `applyMembership`
 * came to read `undefined` and fail on every delivery.
 */
export type WorkosMembership = {
  id: string;
  userId: string;
  organizationId: string;
  role: { slug: string };
  status: string;
  updatedAt: string;
};

/**
 * Which membership an event is about and when WorkOS last changed it. Needs no
 * role, so a deletion carrying a role slug the app does not know still works.
 * An unparseable `updatedAt` is logged and left out rather than thrown, which
 * would make WorkOS retry a delivery that can never succeed.
 */
export function membershipRefFrom(data: {
  id: string;
  userId: string;
  organizationId: string;
  updatedAt: string;
}) {
  const updatedAt = Date.parse(data.updatedAt);
  if (Number.isNaN(updatedAt)) {
    console.warn("ignoring unparseable membership updatedAt", {
      membershipId: data.id,
      updatedAt: data.updatedAt,
    });
  }
  return {
    workosUserId: data.userId,
    organizationId: data.organizationId,
    workosMembershipId: data.id,
    workosUpdatedAt: Number.isNaN(updatedAt) ? undefined : updatedAt,
  };
}

export function membershipFrom(data: WorkosMembership) {
  return {
    ...membershipRefFrom(data),
    role: toCompanyRole(data.role.slug),
    status: data.status,
  };
}
