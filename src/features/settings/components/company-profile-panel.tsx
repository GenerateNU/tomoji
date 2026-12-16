"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { COUNTRIES } from "@convex/models/countries";
import { RiAddLine } from "@remixicon/react";
import { toast } from "sonner";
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
  const bannerSrc = bannerUpload.previewUrl ?? banner.url;
  const logoSrc = logoUpload.previewUrl ?? logo.url;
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
        <div className="relative h-44 w-full overflow-hidden rounded-lg bg-blue-subtle">
          {bannerSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- a blob URL; next/image cannot optimize it
            <img src={bannerSrc} alt="Company banner" className="size-full object-cover" />
          ) : null}
          {isAdmin ? (
            <div
              className={
                bannerSrc
                  ? "absolute right-3 bottom-3"
                  : "absolute inset-0 flex items-center justify-center"
              }
            >
              <ImagePickButton
                variant="primary"
                size="icon"
                className="size-9 rounded-full"
                icon={RiAddLine}
                label={bannerSrc ? "Change banner" : "Upload banner"}
                tooltip={bannerSrc ? "Change banner" : "Upload banner"}
                disabled={bannerUpload.uploading}
                onPick={(file) => void pickImage("company-banner", file)}
              />
            </div>
          ) : null}
          {bannerUpload.uploading ? (
            <span role="status" className="sr-only">
              Uploading banner…
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-4">
          <div className="relative size-16 shrink-0 overflow-hidden rounded-lg bg-blue-subtle">
            {logoSrc ? (
              // eslint-disable-next-line @next/next/no-img-element -- a blob URL; next/image cannot optimize it
              <img src={logoSrc} alt="Company logo" className="size-full object-cover" />
            ) : null}
            {isAdmin ? (
              <div
                className={
                  logoSrc
                    ? "absolute right-1 bottom-1"
                    : "absolute inset-0 flex items-center justify-center"
                }
              >
                <ImagePickButton
                  variant="primary"
                  size="icon-sm"
                  className="size-8 rounded-full"
                  icon={RiAddLine}
                  label={logoSrc ? "Change logo" : "Upload logo"}
                  tooltip={logoSrc ? "Change logo" : "Upload logo"}
                  disabled={logoUpload.uploading}
                  onPick={(file) => void pickImage("company-profile-picture", file)}
                />
              </div>
            ) : null}
            {logoUpload.uploading ? (
              <span role="status" className="sr-only">
                Uploading logo…
              </span>
            ) : null}
          </div>
          <div className="min-w-0">
            <p className="truncate text-body-lg font-medium text-gray-950">{company.name}</p>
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
        required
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
