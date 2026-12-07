import { errorCode, errorMessage, errorReason } from "@/lib/errors";
import { invitationError } from "@/features/team/lib/invitation-errors";

/** Shown to the signed-in user when their own access is being changed elsewhere. */
export const OWN_ACCESS_CHANGING_MESSAGE =
  "Another admin is changing your access right now. Try again in a few minutes.";

const REASONS: Record<string, string> = {
  name_blank: "Enter your name.",
  name_too_long: "Use 100 characters or fewer for your name.",
  last_admin: "Make someone else an admin first. A company needs at least one admin.",
  change_in_progress: "This person's access is already being changed. Try again in a few minutes.",
  cannot_change_own_role: "You can't change your own role.",
  cannot_remove_self: "You can't remove yourself. Delete your account instead.",
  invite_not_resendable: "This invitation can no longer be resent. Revoke it and invite again.",
  already_registered: "That email already has an account, so it can't be invited.",
  already_in_company: "That person is already on the team.",
  invite_already_pending: "A newer invitation is already pending for this email.",
  too_many_invites: "Invite up to 20 people at a time.",
  no_invites: "Enter at least one email address.",
};

/** Copy for a failed settings action, keyed by the backend's reason first. */
export function settingsError(
  error: unknown,
  fallback?: string,
  overrides?: Partial<Record<"not_found" | "forbidden", string>>,
): string {
  const reason = errorReason(error);
  if (reason !== null && reason in REASONS) return REASONS[reason];
  const code = errorCode(error);
  if (code === "not_found")
    return overrides?.not_found ?? "That person or invitation is no longer available.";
  if (code === "forbidden") return overrides?.forbidden ?? "Only company admins can do this.";
  if (code === "upstream_failure" && fallback) return fallback;
  return errorMessage(error);
}

/** Pending-invite failures keep the existing "check before retrying" wording. */
export function revokeError(error: unknown): string {
  return invitationError(error, "cancel");
}
