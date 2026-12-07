"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { errorReason } from "@/lib/errors";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { iconProps } from "@/lib/icons";
import { useOnboardingDraft } from "../hooks/use-onboarding-draft";
import { ONBOARDING_LABELS, previousPath, stepIndex } from "../lib/steps";
import { DUPLICATE_LINK_ERROR } from "@/features/profile/lib/links";
import { additionalLinkErrors, duplicateLinks, linkError, normalizeLink } from "../lib/validation";
import { OnboardingShell, StepHeading } from "./onboarding-shell";
import { ProfilePreview } from "./profile-preview";
import { StepActions } from "./step-actions";

/** Matches `MAX_ADDITIONAL_LINKS` in the creators schema. */
const MAX_ADDITIONAL_LINKS = 3;

type Errors = { github?: string; linkedin?: string; additional: Record<number, string> };

/** Step 4. Where companies can see the creator's work. Every field is optional. */
export function PortfolioStep({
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
  const update = useMutation(api.creators.update);
  const completeOnboarding = useMutation(api.creators.completeOnboarding);
  const [errors, setErrors] = useState<Errors>({ additional: {} });
  const [pending, setPending] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  // Computed every render but only shown once a link field loses focus or
  // Continue is pressed, so typing doesn't flash errors. Editing any link hides
  // them again until the next blur. Only the later copy is marked: a row that
  // repeats an earlier row, GitHub or LinkedIn.
  const duplicates = duplicateLinks(draft.additionalLinks, [draft.githubLink, draft.linkedinLink]);
  const duplicateError = (isDuplicate: boolean) =>
    showDuplicates && isDuplicate ? DUPLICATE_LINK_ERROR : undefined;

  function setLink(index: number, value: string) {
    // A duplicate error depends on every row, so editing one clears them all.
    setShowDuplicates(false);
    setErrors((current) => ({ ...current, additional: {} }));
    setDraft({
      additionalLinks: draft.additionalLinks.map((link, position) =>
        position === index ? value : link,
      ),
    });
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setShowDuplicates(true);
    const additional = additionalLinkErrors(draft.additionalLinks, [
      draft.githubLink,
      draft.linkedinLink,
    ]);
    const found: Errors = {
      github: linkError(draft.githubLink) ?? undefined,
      linkedin: linkError(draft.linkedinLink) ?? undefined,
      additional,
    };
    setErrors(found);
    if (
      found.github !== undefined ||
      found.linkedin !== undefined ||
      Object.keys(additional).length > 0
    ) {
      return;
    }

    setPending(true);
    try {
      await update({
        githubLink: normalizeLink(draft.githubLink),
        linkedinLink: normalizeLink(draft.linkedinLink),
        additionalLinks: draft.additionalLinks
          .map((link) => normalizeLink(link))
          .filter((link): link is string => link !== null),
      });
      await completeOnboarding({});
      router.push("/onboarding/ready");
    } catch (error) {
      const duplicate = errorReason(error) === "duplicate_link";
      if (duplicate) setShowDuplicates(true);
      setErrors({
        ...found,
        github: duplicate ? DUPLICATE_LINK_ERROR : "We couldn't save your profile. Try again.",
      });
      setPending(false);
    }
  }

  return (
    <OnboardingShell
      steps={ONBOARDING_LABELS}
      current={stepIndex("portfolio")}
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
          title="Where can companies find you?"
          description="We'll use this information to help companies review your portfolio."
        />

        <div className="flex flex-col gap-6">
          <TextField
            label="GitHub Profile"
            placeholder="Enter URL"
            inputMode="url"
            value={draft.githubLink}
            error={errors.github}
            onBlur={() => {
              setShowDuplicates(true);
              setErrors((current) => ({
                ...current,
                github: linkError(draft.githubLink) ?? undefined,
              }));
            }}
            onChange={(event) => {
              setDraft({ githubLink: event.target.value });
              setShowDuplicates(false);
              setErrors((current) => ({ ...current, github: undefined, additional: {} }));
            }}
          />
          <TextField
            label="LinkedIn Profile"
            placeholder="Enter URL"
            inputMode="url"
            value={draft.linkedinLink}
            error={errors.linkedin}
            onBlur={() => {
              setShowDuplicates(true);
              setErrors((current) => ({
                ...current,
                linkedin: linkError(draft.linkedinLink) ?? undefined,
              }));
            }}
            onChange={(event) => {
              setDraft({ linkedinLink: event.target.value });
              setShowDuplicates(false);
              setErrors((current) => ({ ...current, linkedin: undefined, additional: {} }));
            }}
          />

          {draft.additionalLinks.map((link, index) => (
            <div key={index} className="flex items-start gap-3">
              <TextField
                className="flex-1"
                label={`Link ${index + 1}`}
                placeholder="Enter URL"
                inputMode="url"
                value={link}
                error={errors.additional[index] ?? duplicateError(duplicates.includes(index))}
                onBlur={() => {
                  setShowDuplicates(true);
                  const message = linkError(link);
                  setErrors((current) => ({
                    ...current,
                    additional: message
                      ? { ...current.additional, [index]: message }
                      : current.additional,
                  }));
                }}
                onChange={(event) => setLink(index, event.target.value)}
              />
              <button
                type="button"
                aria-label={`Remove link ${index + 1}`}
                className="mt-9 shrink-0 cursor-pointer rounded-xs p-1 text-gray-500 transition-colors outline-none hover:text-gray-950 focus-visible:ring-4 focus-visible:ring-blue-primary/25"
                onClick={() => {
                  // Rows shift up, so per-row errors would land on the wrong link.
                  setErrors((current) => ({ ...current, additional: {} }));
                  setDraft({
                    additionalLinks: draft.additionalLinks.filter(
                      (_, position) => position !== index,
                    ),
                  });
                }}
              >
                <RiDeleteBinLine {...iconProps} size={18} />
              </button>
            </div>
          ))}

          {draft.additionalLinks.length < MAX_ADDITIONAL_LINKS && (
            <Button
              type="button"
              variant="primary-subtle"
              size="sm"
              icon={RiAddLine}
              className="w-fit"
              onClick={() => setDraft({ additionalLinks: [...draft.additionalLinks, ""] })}
            >
              Add link
            </Button>
          )}
        </div>

        <StepActions
          back={previousPath("portfolio")}
          pending={pending}
          pendingLabel="Saving your profile…"
        />
      </form>
    </OnboardingShell>
  );
}
