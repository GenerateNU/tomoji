"use client";

import { useActionState, useId, useState } from "react";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { toast } from "sonner";
import { requestPasswordResetAction, type ForgotPasswordState } from "@/app/auth/actions";
import { ReadOnlyField } from "@/components/read-only-field";
import { TextField } from "@/components/text-field";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";
import type { Me } from "@/features/users/hooks/use-me";
import { useImagePickUpload } from "../hooks/use-image-pick-upload";
import { useSettingsSession } from "../hooks/use-settings-session";
import { OWN_ACCESS_CHANGING_MESSAGE, settingsError } from "../lib/settings-errors";
import { DeleteAccountDialog } from "./delete-account-dialog";
import { ImagePickButton } from "./photo-picker";
import { SettingsPanelFrame } from "./settings-panel-frame";

type CompanyMe = Extract<Me, { synced: true; role: "company" }>;

const initialResetState: ForgotPasswordState = {
  values: {},
  fieldErrors: {},
  formError: null,
  sentTo: null,
};

function fullName(me: Pick<CompanyMe, "firstName" | "lastName">): string {
  return [me.firstName.trim(), me.lastName.trim()].filter(Boolean).join(" ");
}

/** Your name, photo, sign-in email, password reset, and account deletion. */
export function AccountPanel({ me, companyName }: { me: CompanyMe; companyName: string }) {
  const updateMe = useAction(api.users.updateMe);
  const { drafts, setDraft, reportBusy } = useSettingsSession();
  const saved = fullName(me);
  const name = drafts.name ?? saved;
  const dirty = drafts.name !== undefined && drafts.name.trim() !== saved;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const picture = useProfilePicture(me.profilePictureMediaId ?? undefined);
  const photo = useImagePickUpload("profile-picture");

  const statusId = useId();
  const [state, requestReset, pending] = useActionState(
    requestPasswordResetAction,
    initialResetState,
  );
  const [deleting, setDeleting] = useState(false);
  const deleteStatus = useQuery(api.users.removeMeStatus);
  const deleteBlockedId = useId();
  const blockedReason = deleteStatus?.allowed === false ? deleteStatus.reason : null;
  const resetError = state.formError ?? state.fieldErrors.email;
  const linkSent = state.sentTo !== null;

  async function save() {
    setSaving(true);
    setSaveError(null);
    try {
      await updateMe({ name });
      setDraft("name", undefined);
      toast.success("Profile updated.");
    } catch (failure) {
      setSaveError(settingsError(failure, "We couldn't save your name. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function pickPhoto(file: File) {
    reportBusy("photo", true);
    try {
      if (await photo.pick(file)) toast.success("Photo updated.");
    } finally {
      reportBusy("photo", false);
    }
  }

  return (
    <SettingsPanelFrame
      tab="account"
      title="Account"
      dirty={dirty}
      saving={saving}
      error={saveError}
      onSave={() => void save()}
      onCancel={() => {
        setDraft("name", undefined);
        setSaveError(null);
      }}
      after={
        <div className="flex flex-col gap-6">
          <form action={requestReset} className="flex flex-col items-start gap-2">
            <input type="hidden" name="email" value={me.email} />
            <p className="text-body-sm text-gray-500">Password</p>
            <Button
              type="submit"
              variant="secondary-subtle"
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
              {resetError ? (
                <p role="alert" className="text-body-sm text-red-600">
                  {resetError}
                </p>
              ) : null}
            </div>
          </form>
          <div className="flex flex-col items-start gap-3 border-t border-gray-100 pt-6">
            <h3 className="text-body-sm text-gray-500">Delete account</h3>
            <p className="text-body-sm text-gray-500">
              Removes your access to {companyName}. Campaigns and payments stay with the company.
            </p>
            {/* Cancels the column gap while empty, so it only takes space when blocked. */}
            <div id={deleteBlockedId} role="status" className="empty:-mt-3">
              {blockedReason === "last_admin" ? (
                <p className="text-body-sm text-gray-700">
                  You’re the only admin of {companyName}. Make someone else an admin in Team before
                  deleting your account.
                </p>
              ) : blockedReason === "change_in_progress" ? (
                <p className="text-body-sm text-gray-700">{OWN_ACCESS_CHANGING_MESSAGE}</p>
              ) : null}
            </div>
            <Button
              type="button"
              variant="destructive-subtle"
              // Disabled until the check loads, and while blocked; removeMe enforces it too.
              disabled={deleteStatus === undefined || blockedReason !== null}
              aria-describedby={blockedReason !== null ? deleteBlockedId : undefined}
              onClick={() => setDeleting(true)}
            >
              Delete account
            </Button>
          </div>
          <DeleteAccountDialog
            open={deleting}
            onOpenChange={setDeleting}
            companyName={companyName}
          />
        </div>
      }
    >
      <div className="flex items-center gap-4">
        <Avatar
          size={64}
          initials={getInitials(saved || me.email)}
          src={photo.previewUrl ?? picture.url}
        />
        <ImagePickButton label="Change photo" disabled={photo.uploading} onPick={pickPhoto}>
          {photo.uploading ? "Uploading…" : "Change photo"}
        </ImagePickButton>
      </div>
      {photo.error ? (
        <p role="alert" className="text-body-sm text-red-600">
          {photo.error}
        </p>
      ) : null}
      <TextField
        label="Name"
        required
        autoComplete="name"
        maxLength={100}
        value={name}
        onChange={(event) => {
          setDraft("name", event.target.value);
          setSaveError(null);
        }}
      />
      <ReadOnlyField label="Email" helper="Your sign-in email can't be changed here.">
        {me.email}
      </ReadOnlyField>
    </SettingsPanelFrame>
  );
}
