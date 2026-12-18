"use client";

import { useId, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@convex/_generated/api";
import { toast } from "sonner";
import { TextField } from "@/components/text-field";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ImagePickButton } from "@/features/settings/components/photo-picker";
import { useImagePickUpload } from "@/features/settings/hooks/use-image-pick-upload";
import { settingsError } from "@/features/settings/lib/settings-errors";
import type { Me } from "@/features/users/hooks/use-me";
import { useProfilePicture } from "../hooks/use-profile-picture";
import { GeneralSettingsSection } from "./general-settings-section";
import { OperatorInvitations } from "./operator-invitations";

/**
 * The account fields these settings render. `users.me` gives creators and
 * operators the same shape, so the role cannot be pulled out of that union;
 * the caller checks it and `RequireAccount` enforces it.
 */
export type OperatorMe = Pick<
  Extract<Me, { synced: true }>,
  "firstName" | "lastName" | "email" | "profilePictureMediaId"
>;

function fullName({ firstName, lastName }: Pick<OperatorMe, "firstName" | "lastName">): string {
  return [firstName.trim(), lastName.trim()].filter(Boolean).join(" ");
}

/**
 * An operator's own account. Everything here belongs to the `users` row, which
 * is all an operator has: they own no creator profile and no company.
 */
export function OperatorSettings({ me }: { me: OperatorMe }) {
  return (
    <Tabs defaultValue="account" className="gap-8 sm:gap-11">
      <TabsList aria-label="Settings">
        <TabsTrigger value="account">Account</TabsTrigger>
        <TabsTrigger value="invitations">Invitations</TabsTrigger>
      </TabsList>
      {/* Kept mounted so a half-typed name survives a look at the invitations. */}
      <TabsContent value="account" keepMounted>
        <div className="space-y-8 sm:space-y-11">
          <AccountSection me={me} />
          <GeneralSettingsSection key={me.email} email={me.email} />
        </div>
      </TabsContent>
      {/* Not kept mounted: invitations are only read once someone asks for them. */}
      <TabsContent value="invitations">
        <OperatorInvitations />
      </TabsContent>
    </Tabs>
  );
}

/** Photo and name. The photo attaches as soon as it uploads; the name is saved.
 *  Email and password sit in General below, so they are not repeated here. */
function AccountSection({ me }: { me: OperatorMe }) {
  const headingId = useId();
  const updateMe = useAction(api.users.updateMe);
  const saved = fullName(me);
  const [draft, setDraft] = useState<string>();
  const name = draft ?? saved;
  const dirty = draft !== undefined && draft.trim() !== saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shared with the sidebar avatar, so the same picture is fetched once.
  const picture = useProfilePicture(me.profilePictureMediaId ?? undefined, { shared: true });
  const photo = useImagePickUpload("profile-picture");

  async function save() {
    const submitted = name;
    setSaving(true);
    setError(null);
    try {
      await updateMe({ name: submitted });
      // Anything typed while the rename was in flight is still theirs to save.
      setDraft((current) => (current === submitted ? undefined : current));
      toast.success("Profile updated.");
    } catch (failure) {
      setError(settingsError(failure, "We couldn't save your name. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function pickPhoto(file: File) {
    if (await photo.pick(file)) toast.success("Photo updated.");
  }

  return (
    <section
      aria-labelledby={headingId}
      className="w-full max-w-3xl space-y-6 rounded-lg bg-card p-5 shadow-card"
    >
      <h2 id={headingId} className="text-body font-medium">
        Account
      </h2>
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
      <form
        noValidate
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (dirty && !saving) void save();
        }}
      >
        <TextField
          label="Name"
          required
          autoComplete="name"
          maxLength={100}
          value={name}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
        />
        {error ? (
          <p role="alert" className="text-body-sm text-red-600">
            {error}
          </p>
        ) : null}
        {dirty ? (
          <div className="flex items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="secondary-ghost"
              disabled={saving}
              onClick={() => {
                setDraft(undefined);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={saving} aria-busy={saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        ) : null}
      </form>
    </section>
  );
}
