"use client";

import { startTransition, useEffect, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@convex/_generated/api";
import { signOutAction } from "@/app/auth/actions";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import { errorCode, errorReason } from "@/lib/errors";
import { useSettingsSession } from "../hooks/use-settings-session";
import { OWN_ACCESS_CHANGING_MESSAGE, settingsError } from "../lib/settings-errors";

/**
 * Confirms, deletes the account, and signs out. After success the dialog stays
 * pending: the account is already gone, so any further read would fail.
 */
export function DeleteAccountDialog({
  open,
  onOpenChange,
  companyName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyName: string;
}) {
  const removeMe = useAction(api.users.removeMe);
  const { reportBusy } = useSettingsSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    reportBusy("delete", pending);
  }, [pending, reportBusy]);

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      await removeMe({});
    } catch (failure) {
      // A retry after success finds the account already deactivated.
      if (errorCode(failure) !== "account_deactivated") {
        setError(
          errorReason(failure) === "change_in_progress"
            ? OWN_ACCESS_CHANGING_MESSAGE
            : settingsError(failure, "We couldn't delete your account. Try again."),
        );
        setPending(false);
        return;
      }
    }
    startTransition(() => signOutAction());
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
      title="Delete account?"
      description={`Deleting your account signs you out and removes your access to ${companyName}. Campaigns and payments stay with the company. This cannot be undone.`}
      confirmLabel="Delete account"
      confirmVariant="destructive"
      cancelVariant="secondary-subtle"
      pending={pending}
      error={error}
      onConfirm={() => void confirm()}
    />
  );
}
