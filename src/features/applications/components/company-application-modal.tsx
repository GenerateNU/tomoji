"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  RiBriefcaseLine,
  RiCakeLine,
  RiCheckLine,
  RiCloseLine,
  RiFlagLine,
  RiTranslate2,
} from "@remixicon/react";
import { Modal } from "@/components/modal";
import { CreatorAvatar } from "@/components/creator-avatar";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ProfileChips,
  ProfileFact,
  ProfileSocialLinks,
} from "@/features/profile/components/creator-profile-parts";
import { useApplicantDetails } from "../hooks/use-applicant-details";
import { companyApplicationStatusTag } from "../lib/company-application-status";
import { formatAppliedDate } from "../lib/format";
import { CreatorStatTiles } from "@/features/profile/components/creator-stat-tiles";
import { errorMessage, errorReason } from "@/lib/errors";

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
  profilePictureMediaId?: Id<"mediaUploads">;
  opportunityTitle: string;
  campaignTitle: string;
  status: Doc<"applications">["status"];
  appliedAt: number;
};

/**
 * Holds the profile's place, at roughly its height, until every part has
 * loaded, so the dialog opens at its final size instead of growing as data
 * arrives.
 */
function ApplicantSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <span className="sr-only">Loading applicant…</span>
      <Skeleton className="h-5 w-48" />
      <div className="grid grid-cols-3 gap-4">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
      <Skeleton className="h-16 w-40" />
      <Skeleton className="h-28" />
    </div>
  );
}

/**
 * Why a decision was refused. `invalid_state` covers three different
 * situations here and the generic wording for it sends people to reload,
 * which fixes none of them.
 */
function decisionError(caught: unknown): string {
  switch (errorReason(caught)) {
    case "opportunity_not_open":
      return "This opportunity is closed, so it can't take new offers. Reopen it to decide on this application.";
    case "campaign_not_open":
      return "This campaign is closed, so it can't take new offers. Reopen it to decide on this application.";
    case "application_not_pending":
      return "Someone has already decided on this application.";
    default:
      return errorMessage(caught);
  }
}

/**
 * One applicant, with enough of their profile to decide on. Accepting sends an
 * offer rather than creating an assignment: the creator still has to take it,
 * which is what moves the row to the Offers tab.
 */
export function CompanyApplicationModal({
  row,
  onOpenChange,
}: {
  row: Row | null;
  onOpenChange: (open: boolean) => void;
}) {
  // Kept while the dialog animates out, then cleared so its queries stop.
  const [shown, setShown] = useState(row);
  if (row !== null && row !== shown) setShown(row);
  const { creator, stats, application, countries, labels, ready } = useApplicantDetails(shown);
  const offer = useMutation(api.applications.offer);
  const reject = useMutation(api.applications.reject);
  const [pending, setPending] = useState<"accept" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(action: "accept" | "reject") {
    if (shown === null) return;
    setPending(action);
    setError(null);
    try {
      if (action === "accept") await offer({ applicationId: shown.applicationId });
      else await reject({ applicationId: shown.applicationId });
      onOpenChange(false);
      // Accepting sends an offer, so the row leaves this tab; say where it went.
      toast.success(
        <>
          <span className="font-medium text-gray-950">{shown.creatorName}</span>{" "}
          {action === "accept" ? "accepted. Moved to Offers." : "rejected. Moved to Archived."}
        </>,
      );
    } catch (caught) {
      setError(decisionError(caught));
    } finally {
      setPending(null);
    }
  }

  const country = countries?.find((entry) => entry.code === creator?.countryOfResidence);
  const joined =
    creator &&
    new Date(creator.joinedAt).toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    });
  // Only a pending application still has a decision to make. It carries no
  // tag in the header: the Accept and Reject buttons already say where it stands.
  const decidable = shown?.status === "pending";
  const tag = shown && !decidable ? companyApplicationStatusTag(shown.status) : null;

  return (
    <Modal
      open={row !== null}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(open) => {
        if (!open && row === null) setShown(null);
      }}
      leading={
        shown && (
          <span aria-hidden className="flex">
            <CreatorAvatar
              size={48}
              tone="neutral"
              name={shown.creatorName}
              mediaId={shown.profilePictureMediaId}
            />
          </span>
        )
      }
      title={<span className="break-words">{shown?.creatorName ?? ""}</span>}
      titleAddon={
        tag && (
          <Tag size="md" tone={tag.tone}>
            {tag.label}
          </Tag>
        )
      }
      subtitle={
        ready && joined ? (
          <p className="text-body-sm text-gray-500">Joined {joined}</p>
        ) : (
          <Skeleton className="h-4 w-32" />
        )
      }
      className="max-w-[818px]"
      footer={
        decidable ? (
          <div className="flex flex-col gap-3">
            {error !== null && (
              <p role="alert" className="text-body-sm text-red-600">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <Button
                variant="destructive-subtle"
                icon={RiCloseLine}
                disabled={!ready || pending !== null}
                onClick={() => void decide("reject")}
              >
                Reject Application
              </Button>
              <Button
                icon={RiCheckLine}
                disabled={!ready || pending !== null}
                aria-busy={pending === "accept"}
                onClick={() => void decide("accept")}
              >
                Accept Application
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {/* What they applied to comes first, and before the profile loads: a
          creator can apply to several opportunities, and the decision is about
          this one. */}
      {shown && (
        <section
          aria-label="Opportunity"
          className="mb-6 flex items-start gap-3 rounded-sm border border-gray-200 p-4"
        >
          <RiBriefcaseLine aria-hidden className="mt-0.5 size-5 shrink-0 text-gray-500" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-body-sm text-gray-500">Applied to</p>
            <p className="text-body-lg font-medium break-words text-gray-950">
              {shown.opportunityTitle}
            </p>
            <p className="text-body-sm break-words text-gray-500">
              {shown.campaignTitle} · Applied {formatAppliedDate(shown.appliedAt)}
            </p>
          </div>
        </section>
      )}

      {!ready || creator === undefined ? (
        <ApplicantSkeleton />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {creator.age !== undefined && (
              <ProfileFact icon={RiCakeLine} value={String(creator.age)} />
            )}
            {country && <ProfileFact icon={RiFlagLine} value={country.name} />}
            {creator.languages.length > 0 && (
              <ProfileFact
                icon={RiTranslate2}
                value={creator.languages.map(labels.language).join(", ")}
              />
            )}
          </div>

          <CreatorStatTiles followerRange={creator.followerRange} stats={stats} />

          <div className="grid gap-6 sm:grid-cols-2">
            <ProfileChips label="Niches" values={creator.niches.map(labels.niche)} />
            <ProfileChips label="Skills" values={creator.skills.map(labels.skill)} />
          </div>

          <ProfileSocialLinks
            xId={creator.xId}
            githubLink={creator.githubLink}
            linkedinLink={creator.linkedinLink}
            additionalLinks={creator.additionalLinks}
          />

          <div className="flex flex-col gap-2">
            <p className="text-body-lg font-medium text-gray-950">Application note</p>
            <div className="rounded-sm bg-gray-50 p-4">
              <p className="text-body whitespace-pre-wrap text-gray-700">
                {application?.note?.trim() || "No note was left with this application."}
              </p>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
