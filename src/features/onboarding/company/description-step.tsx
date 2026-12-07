"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TextAreaField } from "@/components/text-area-field";
import { TextField } from "@/components/text-field";
import { OnboardingShell, StepHeading } from "../components/onboarding-shell";
import { StepActions } from "../components/step-actions";
import { linkError, normalizeLink, requiredError } from "../lib/validation";
import { CompanyPreview } from "./company-preview";
import { COMPANY_LABELS, companyStepIndex, companyStepPath } from "./steps";

/** Matches `MAX_DESCRIPTION_LENGTH` in the backend, which rejects anything longer. */
const MAX_DESCRIPTION = 200;

type Errors = { website?: string; description?: string };

type Company = {
  name: string;
  website?: string;
  description?: string;
  profilePictureMediaId?: Id<"mediaUploads">;
  bannerMediaId?: Id<"mediaUploads">;
};

/** What the company does, and where to find it. The first step with a screen. */
export function DescriptionStep({ company }: { company: Company }) {
  const router = useRouter();
  const update = useMutation(api.companies.update);
  const [website, setWebsite] = useState(company.website ?? "");
  const [description, setDescription] = useState(company.description ?? "");
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  function clear(field: keyof Errors) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const found: Errors = {
      website: linkError(website, "Enter a valid website") ?? undefined,
      description: requiredError(description, "Tell creators what your company does") ?? undefined,
    };
    setErrors(found);
    if (Object.values(found).some((message) => message !== undefined)) return;

    setPending(true);
    try {
      await update({
        website: normalizeLink(website),
        description: description.trim(),
      });
      router.push(companyStepPath("profile-photo"));
    } catch {
      setErrors({ description: "We couldn't save that. Try again." });
      setPending(false);
    }
  }

  return (
    <OnboardingShell
      steps={COMPANY_LABELS}
      current={companyStepIndex("description")}
      align="top"
      aside={
        <CompanyPreview
          name={company.name}
          website={website}
          description={description}
          pictureMediaId={company.profilePictureMediaId}
          bannerMediaId={company.bannerMediaId}
        />
      }
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-8">
        <StepHeading
          title="Give us more details"
          description="We will use this information to connect you with the right creators"
        />

        <div className="flex flex-col gap-6">
          <TextField
            label="Link your website"
            placeholder="www.companyname.com"
            inputMode="url"
            autoComplete="url"
            value={website}
            error={errors.website}
            onBlur={() =>
              setErrors((current) => ({
                ...current,
                website: linkError(website, "Enter a valid website") ?? undefined,
              }))
            }
            onChange={(event) => {
              setWebsite(event.target.value);
              clear("website");
            }}
          />
          <TextAreaField
            label="Company description"
            required
            placeholder="Write a message..."
            rows={5}
            maxLength={MAX_DESCRIPTION}
            value={description}
            error={errors.description}
            onChange={(event) => {
              setDescription(event.target.value);
              clear("description");
            }}
          />
        </div>

        {/* No Back: the step before this one is signup, which cannot be redone. */}
        <StepActions back={null} pending={pending} />
      </form>
    </OnboardingShell>
  );
}
