"use client";

import { useState } from "react";
import { useAction } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { toast } from "sonner";
import { Avatar, CompanyAvatar, getInitials } from "@/components/ui/avatar";
import { TextField } from "@/components/text-field";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";
import type { Me } from "@/features/users/hooks/use-me";
import { useImagePickUpload } from "../hooks/use-image-pick-upload";
import { useSettingsSession } from "../hooks/use-settings-session";
import { settingsError } from "../lib/settings-errors";
import { ImagePickButton } from "./photo-picker";
import { SettingsPanelFrame } from "./settings-panel-frame";
import { SettingsSkeleton } from "./settings-skeleton";

type CompanyMe = Extract<Me, { synced: true; role: "company" }>;

export function fullName(me: Pick<CompanyMe, "firstName" | "lastName">): string {
  return [me.firstName.trim(), me.lastName.trim()].filter(Boolean).join(" ");
}

/** Your name, photo, and role, plus the company you belong to. */
export function ProfilePanel({ me }: { me: CompanyMe }) {
  const updateMe = useAction(api.users.updateMe);
  const company = useQuery(api.companies.me, {});
  const { drafts, setDraft, reportBusy } = useSettingsSession();
  const saved = fullName(me);
  const name = drafts.name ?? saved;
  const dirty = drafts.name !== undefined && drafts.name.trim() !== saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picture = useProfilePicture(me.profilePictureMediaId ?? undefined);
  const photo = useImagePickUpload("profile-picture");
  const logo = useCompanyLogo(company?.profilePictureMediaId);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await updateMe({ name });
      setDraft("name", undefined);
      toast.success("Profile updated.");
    } catch (failure) {
      setError(settingsError(failure, "We couldn't save your name. Try again."));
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

  if (company === undefined) return <SettingsSkeleton label="Loading your profile…" />;

  return (
    <SettingsPanelFrame
      tab="profile"
      title="Profile"
      dirty={dirty}
      saving={saving}
      error={error}
      onSave={() => void save()}
      onCancel={() => {
        setDraft("name", undefined);
        setError(null);
      }}
    >
      <div className="flex items-center gap-4">
        <Avatar
          size={64}
          initials={getInitials(saved || me.email)}
          src={photo.previewUrl ?? picture.url}
        />
        <div className="flex min-w-0 flex-col items-start gap-2">
          <p className="text-body-sm text-gray-500">
            {me.companyRole === "admin" ? "Admin" : "Member"}
          </p>
          <ImagePickButton label="Change photo" disabled={photo.uploading} onPick={pickPhoto}>
            {photo.uploading ? "Uploading…" : "Change photo"}
          </ImagePickButton>
        </div>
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
          setError(null);
        }}
      />
      <div className="flex flex-col gap-2">
        <p className="text-body-sm text-gray-500">Company</p>
        <div className="flex items-center gap-3">
          <CompanyAvatar
            size={32}
            initials={company.name.slice(0, 1).toUpperCase()}
            src={logo.url}
          />
          <span className="min-w-0 truncate text-body text-gray-950">{company.name}</span>
        </div>
      </div>
    </SettingsPanelFrame>
  );
}
