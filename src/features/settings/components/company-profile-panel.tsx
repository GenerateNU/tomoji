"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { COUNTRIES } from "@convex/models/countries";
import { toast } from "sonner";
import { CompanyAvatar } from "@/components/ui/avatar";
import { TextAreaField } from "@/components/text-area-field";
import { TextField } from "@/components/text-field";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { linkError, normalizeLink, requiredError } from "@/features/onboarding/lib/validation";
import type { CompanyMediaKind } from "@/features/onboarding/company/media-kinds";
import type { Me } from "@/features/users/hooks/use-me";
import { useImagePickUpload } from "../hooks/use-image-pick-upload";
import { useSettingsSession } from "../hooks/use-settings-session";
import { ImagePickButton } from "./photo-picker";
import { SettingsPanelFrame } from "./settings-panel-frame";
import { SettingsSkeleton } from "./settings-skeleton";

/** Matches `MAX_DESCRIPTION_LENGTH` in the backend, which rejects anything longer. */
const MAX_DESCRIPTION = 200;

type Errors = { website?: string; description?: string };

/** The company's banner, logo, website, and description. Only admins can change them. */
export function CompanyProfilePanel({ me }: { me: Extract<Me, { synced: true }> }) {
  const company = useQuery(api.companies.me, {});
  const update = useMutation(api.companies.update);
  const { drafts, setDraft, reportBusy } = useSettingsSession();
  const isAdmin = me.role === "company" && me.companyRole === "admin";
  const banner = useCompanyLogo(company?.bannerMediaId);
  const logo = useCompanyLogo(company?.profilePictureMediaId);
  const logoUpload = useImagePickUpload("company-profile-picture");
  const bannerUpload = useImagePickUpload("company-banner");
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (company === undefined) return <SettingsSkeleton label="Loading company profile…" />;

  const savedWebsite = company.website ?? "";
  const savedDescription = company.description ?? "";
  const website = drafts.website ?? savedWebsite;
  const description = drafts.description ?? savedDescription;
  const dirty = website.trim() !== savedWebsite || description.trim() !== savedDescription;
  const country = COUNTRIES.find((entry) => entry.code === company.countryOfResidence)?.name;

  async function save() {
    const found: Errors = {
      website: linkError(website, "Enter a valid website") ?? undefined,
      description: requiredError(description, "Tell creators what your company does") ?? undefined,
    };
    setErrors(found);
    if (Object.values(found).some((message) => message !== undefined)) return;
    setSaving(true);
    setError(null);
    try {
      await update({ website: normalizeLink(website), description: description.trim() });
      setDraft("website", undefined);
      setDraft("description", undefined);
      toast.success("Company profile updated.");
    } catch {
      setError("We couldn't save the company profile. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function pickImage(kind: CompanyMediaKind, file: File) {
    const upload = kind === "company-banner" ? bannerUpload : logoUpload;
    reportBusy(kind, true);
    try {
      if (await upload.pick(file)) toast.success("Image updated.");
    } finally {
      reportBusy(kind, false);
    }
  }

  const imageError = bannerUpload.error ?? logoUpload.error;

  return (
    <SettingsPanelFrame
      tab="company"
      title="Company profile"
      dirty={isAdmin && dirty}
      saving={saving}
      error={error}
      onSave={() => void save()}
      onCancel={() => {
        setDraft("website", undefined);
        setDraft("description", undefined);
        setErrors({});
        setError(null);
      }}
    >
      <div className="flex flex-col gap-4">
        <div className="relative h-28 overflow-hidden rounded bg-gray-50">
          {(bannerUpload.previewUrl ?? banner.url) ? (
            // eslint-disable-next-line @next/next/no-img-element -- a blob URL; next/image cannot optimize it
            <img
              src={bannerUpload.previewUrl ?? banner.url}
              alt="Company banner"
              className="size-full object-cover"
            />
          ) : null}
        </div>
        {isAdmin ? (
          <div className="flex flex-wrap gap-2">
            <ImagePickButton
              label="Change banner"
              disabled={bannerUpload.uploading}
              onPick={(file) => void pickImage("company-banner", file)}
            >
              {bannerUpload.uploading ? "Uploading…" : "Change banner"}
            </ImagePickButton>
            <ImagePickButton
              label="Change logo"
              disabled={logoUpload.uploading}
              onPick={(file) => void pickImage("company-profile-picture", file)}
            >
              {logoUpload.uploading ? "Uploading…" : "Change logo"}
            </ImagePickButton>
          </div>
        ) : null}
        <div className="flex items-center gap-3">
          <CompanyAvatar
            size={48}
            initials={company.name.slice(0, 1).toUpperCase()}
            src={logoUpload.previewUrl ?? logo.url}
          />
          <div className="min-w-0">
            <p className="truncate text-body font-medium text-gray-950">{company.name}</p>
            {country ? <p className="text-body-sm text-gray-500">{country}</p> : null}
          </div>
        </div>
      </div>
      {imageError ? (
        <p role="alert" className="text-body-sm text-red-600">
          {imageError}
        </p>
      ) : null}
      <TextField
        label="Website"
        autoComplete="url"
        value={website}
        disabled={!isAdmin}
        error={errors.website}
        onChange={(event) => {
          setDraft("website", event.target.value);
          setErrors((current) => ({ ...current, website: undefined }));
        }}
      />
      <TextAreaField
        label="Description"
        maxLength={MAX_DESCRIPTION}
        value={description}
        disabled={!isAdmin}
        error={errors.description}
        onChange={(event) => {
          setDraft("description", event.target.value);
          setErrors((current) => ({ ...current, description: undefined }));
        }}
      />
      {!isAdmin ? (
        <p className="text-body-sm text-gray-500">Only admins can edit the company profile.</p>
      ) : null}
    </SettingsPanelFrame>
  );
}
