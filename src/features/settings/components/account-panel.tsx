"use client";

import { useActionState, useId, useState } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { requestPasswordResetAction, type ForgotPasswordState } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import type { Me } from "@/features/users/hooks/use-me";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { OWN_ACCESS_CHANGING_MESSAGE } from "../lib/settings-errors";
import { SettingsPanelFrame } from "./settings-panel-frame";

const initialResetState: ForgotPasswordState = {
  values: {},
  fieldErrors: {},
  formError: null,
  sentTo: null,
};

/** Your sign-in email, password reset, and account deletion. */
export function AccountPanel({
  me,
  companyName,
}: {
  me: Extract<Me, { synced: true }>;
  companyName: string;
}) {
  const statusId = useId();
  const [state, requestReset, pending] = useActionState(
    requestPasswordResetAction,
    initialResetState,
  );
  const [deleting, setDeleting] = useState(false);
  const deleteStatus = useQuery(api.users.removeMeStatus);
  const deleteBlockedId = useId();
  const blockedReason = deleteStatus?.allowed === false ? deleteStatus.reason : null;
  const error = state.formError ?? state.fieldErrors.email;
  const linkSent = state.sentTo !== null;

  return (
    <SettingsPanelFrame tab="account" title="Account">
      <div className="flex flex-col gap-2">
        <p className="text-body-sm text-gray-500">Email</p>
        <p className="text-body break-words text-gray-950">{me.email}</p>
      </div>
      <form action={requestReset} className="flex flex-col items-start gap-2">
        <input type="hidden" name="email" value={me.email} />
        <p className="text-body-sm text-gray-500">Password</p>
        <Button
          type="submit"
          variant="secondary-subtle"
          size="sm"
          disabled={pending || linkSent}
          aria-busy={pending}
          aria-describedby={statusId}
        >
          {pending ? "Sending link…" : linkSent ? "Reset link sent" : "Change password"}
        </Button>
        <div id={statusId}>
          {linkSent ? (
            <p role="status" className="text-body-sm break-words text-gray-500">
              Check {state.sentTo} for a link to set a new password.
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-body-sm text-red-600">
              {error}
            </p>
          ) : null}
        </div>
      </form>
      <div className="flex flex-col items-start gap-3 border-t border-gray-100 pt-6">
        <h3 className="text-body font-medium text-gray-950">Delete account</h3>
        <p className="text-body-sm text-gray-500">
          Removes your access to {companyName}. Campaigns and payments stay with the company.
        </p>
        {/* Cancels the column gap while empty, so it only takes space when blocked. */}
        <div id={deleteBlockedId} role="status" className="empty:-mt-3">
          {blockedReason === "last_admin" ? (
            <p className="text-body-sm text-gray-700">
              You’re the only admin of {companyName}. Make someone else an admin in Workspace
              members before deleting your account.
            </p>
          ) : blockedReason === "change_in_progress" ? (
            <p className="text-body-sm text-gray-700">{OWN_ACCESS_CHANGING_MESSAGE}</p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="destructive-subtle"
          size="sm"
          // Disabled until the check loads, and while blocked; removeMe enforces it too.
          disabled={deleteStatus === undefined || blockedReason !== null}
          aria-describedby={blockedReason !== null ? deleteBlockedId : undefined}
          onClick={() => setDeleting(true)}
        >
          Delete account
        </Button>
      </div>
      <DeleteAccountDialog open={deleting} onOpenChange={setDeleting} companyName={companyName} />
    </SettingsPanelFrame>
  );
}
