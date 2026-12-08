"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { OnboardingShell, StepHeading } from "../components/onboarding-shell";
import { StepActions } from "../components/step-actions";
import { createCompanyImageUpload } from "./company-media";
import { CompanyPreview } from "./company-preview";
import type { CompanyMediaKind } from "./media-kinds";
import { COMPANY_LABELS, companyStepIndex, companyStepPath } from "./steps";

type Company = {
  name: string;
  website?: string;
  description?: string;
  profilePictureMediaId?: Id<"mediaUploads">;
  bannerMediaId?: Id<"mediaUploads">;
};

/**
 * The last step. Both images are optional, so the button reads "Later" until
 * one is uploaded, and never waits on one.
 */
export function ProfilePhotoStep({ company }: { company: Company }) {
  const router = useRouter();
  const requestUpload = useAction(api.media.requestUpload);
  const completeUpload = useAction(api.media.completeUpload);
  const completeOnboarding = useMutation(api.companies.completeOnboarding);
  const [previews, setPreviews] = useState<Partial<Record<CompanyMediaKind, string>>>({});
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [uploaded, setUploaded] = useState(false);
  const hasImage =
    uploaded || company.profilePictureMediaId !== undefined || company.bannerMediaId !== undefined;

  // The object URLs belong to this step, so they are released when it unmounts.
  useEffect(() => {
    return () => {
      for (const url of Object.values(previews)) URL.revokeObjectURL(url);
    };
  }, [previews]);

  async function pick(kind: CompanyMediaKind, file: File) {
    const preview = URL.createObjectURL(file);
    setPreviews((current) => ({ ...current, [kind]: preview }));
    setError(null);
    setUploading(true);
    try {
      const upload = createCompanyImageUpload(file, kind, { requestUpload, completeUpload });
      await upload.save((phase) =>
        setStatus(phase === "uploading" ? "Uploading your image…" : "Saving your image…"),
      );
      setStatus(null);
      setUploaded(true);
    } catch {
      setError("We couldn't upload that image. Try again.");
      setStatus(null);
    } finally {
      setUploading(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await completeOnboarding({});
      router.replace("/");
    } catch {
      setError("We couldn't finish setting up your profile. Try again.");
      setPending(false);
    }
  }

  // Both copies of the preview take the same props, so they cannot drift apart.
  const preview = {
    name: company.name,
    website: company.website ?? "",
    description: company.description ?? "",
    pictureMediaId: company.profilePictureMediaId,
    bannerMediaId: company.bannerMediaId,
    pictureUrl: previews["company-profile-picture"],
    bannerUrl: previews["company-banner"],
    uploading,
    onPick: (kind: CompanyMediaKind, file: File) => void pick(kind, file),
  };

  return (
    <OnboardingShell
      steps={COMPANY_LABELS}
      current={companyStepIndex("profile-photo")}
      align="top"
      aside={<CompanyPreview {...preview} />}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-8">
        <StepHeading
          title="Customize your profile"
          description="Click your profile picture or banner in the preview to upload images and personalize your company profile."
        />

        {/* The right-hand pane holds the preview from `lg` up and is hidden
            below it, so on narrow screens the preview, and with it the only
            way to upload, sits in the form instead. */}
        <div className="lg:hidden">
          <CompanyPreview {...preview} inline />
        </div>

        {status !== null && (
          <p role="status" className="text-body-sm font-normal text-gray-500">
            {status}
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-body-sm font-normal text-red-600">
            {error}
          </p>
        )}

        <StepActions
          back={companyStepPath("description")}
          pending={pending || uploading}
          label={hasImage ? "Continue" : "Later"}
          pendingLabel={uploading ? "Uploading…" : "Finishing…"}
        />
      </form>
    </OnboardingShell>
  );
}
