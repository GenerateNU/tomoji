"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation } from "convex/react";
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
 *
 * Finishing is reported to the flow, which shows the "all set" screen: the
 * finished company would otherwise send it straight home first.
 */
export function ProfilePhotoStep({
  company,
  onFinishing,
}: {
  company: Company;
  /** Called before finishing, then with whether it worked. */
  onFinishing: (phase: "started" | "failed" | "done") => void;
}) {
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
    onFinishing("started");
    try {
      await completeOnboarding({});
      onFinishing("done");
    } catch {
      onFinishing("failed");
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
      progress="counter"
      asideClassName="bg-blue-subtle"
      aside={<CompanyPreview {...preview} />}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-8">
        <StepHeading
          size="md"
          title="Customize your profile"
          description="Click your profile picture or banner in the preview to upload images and personalize your company profile."
        />

        {/* The right-hand pane holds the preview from `lg` up and is hidden
            below it, so on narrow screens the preview, and with it the only
            way to upload, sits in the form instead. */}
        <div className="flex justify-center lg:hidden">
          <CompanyPreview {...preview} />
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
          split
          quiet={!hasImage}
          label={hasImage ? "Continue" : "Later"}
          pendingLabel={uploading ? "Uploading…" : "Finishing…"}
        />
      </form>
    </OnboardingShell>
  );
}
