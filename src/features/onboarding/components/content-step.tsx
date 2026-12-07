"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { MultiSelectField } from "@/components/multi-select-field";
import { SelectField } from "@/components/select-field";
import { FOLLOWER_RANGE_OPTIONS, toFollowerRange } from "@/lib/follower-range";
import { useOnboardingDraft } from "../hooks/use-onboarding-draft";
import { ONBOARDING_LABELS, nextPath, previousPath, stepIndex } from "../lib/steps";
import { requiredError, selectionError } from "../lib/validation";
import { OnboardingShell, StepHeading } from "./onboarding-shell";
import { ProfilePreview } from "./profile-preview";
import { StepActions } from "./step-actions";

type Errors = { niches?: string; skills?: string; followerRange?: string };

/** Step 3. The niches, skills and reach companies match briefs against. */
export function ContentStep({
  name,
  joinedAt,
  xUsername,
  pictureMediaId,
}: {
  name: string;
  joinedAt: number;
  xUsername: string | null;
  pictureMediaId?: Id<"mediaUploads">;
}) {
  const router = useRouter();
  const { draft, setDraft } = useOnboardingDraft();
  const niches = useQuery(api.niches.list, {});
  const skills = useQuery(api.skills.list, {});
  const update = useMutation(api.creators.update);
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  // Correcting a field clears its own message, so a fixed field stops looking wrong.
  function clear(field: keyof Errors) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const { followerRange } = draft;
    const found: Errors = {
      niches: selectionError(draft.niches, "Select at least one niche") ?? undefined,
      skills: selectionError(draft.skills, "Select at least one skill") ?? undefined,
      followerRange: requiredError(followerRange, "Select your follower range") ?? undefined,
    };
    setErrors(found);
    if (Object.values(found).some((message) => message !== undefined) || followerRange === "") {
      return;
    }

    setPending(true);
    try {
      await update({ niches: draft.niches, skills: draft.skills, followerRange });
      router.push(nextPath("content"));
    } catch {
      setErrors({ niches: "We couldn't save those. Try again." });
      setPending(false);
    }
  }

  return (
    <OnboardingShell
      steps={ONBOARDING_LABELS}
      current={stepIndex("content")}
      asideClassName="bg-blue-subtle/40"
      aside={
        <ProfilePreview
          name={name}
          joinedAt={joinedAt}
          xUsername={xUsername}
          pictureMediaId={pictureMediaId}
        />
      }
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-8">
        <StepHeading
          title="What content do you make?"
          description="We'll use this information to help you connect with the right companies."
        />

        <div className="flex flex-col gap-6">
          <MultiSelectField
            label="Niches"
            required
            placeholder="Select one or more niches"
            searchPlaceholder="Search niches"
            options={(niches ?? []).map((entry) => ({ value: entry.name, label: entry.label }))}
            value={draft.niches}
            error={errors.niches}
            disabled={niches === undefined}
            onValueChange={(value) => {
              setDraft({ niches: value });
              clear("niches");
            }}
          />
          <MultiSelectField
            label="Skills"
            required
            placeholder="Select one or more skills"
            searchPlaceholder="Search skills"
            options={(skills ?? []).map((entry) => ({ value: entry.name, label: entry.label }))}
            value={draft.skills}
            error={errors.skills}
            disabled={skills === undefined}
            onValueChange={(value) => {
              setDraft({ skills: value });
              clear("skills");
            }}
          />
          <SelectField
            label="Follower range"
            required
            placeholder="Select a range"
            helper="Your total following on X. Companies match briefs against it."
            options={FOLLOWER_RANGE_OPTIONS}
            value={draft.followerRange}
            error={errors.followerRange}
            onValueChange={(value) => {
              setDraft({ followerRange: toFollowerRange(value) });
              clear("followerRange");
            }}
          />
        </div>

        <StepActions back={previousPath("content")} pending={pending} />
      </form>
    </OnboardingShell>
  );
}
