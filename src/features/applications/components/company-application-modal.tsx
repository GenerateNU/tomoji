"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { toast } from "sonner";
import { RiCakeLine, RiCheckLine, RiCloseLine, RiFlagLine, RiTranslate2 } from "@remixicon/react";
import { Modal } from "@/components/modal";
import { Spinner } from "@/components/spinner";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/badge";
import { companyApplicationStatusTag, formatAppliedDate } from "../lib/company-application-status";
import {
  ProfileChips,
  ProfileFact,
  ProfileSocialLinks,
} from "@/features/profile/components/creator-profile-parts";
import { useCatalogLabels } from "../hooks/use-catalog-labels";
import { CreatorStatTiles } from "@/features/profile/components/creator-stat-tiles";
import { errorMessage, errorReason } from "@/lib/errors";

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
  campaignTitle: string;
  status: Doc<"applications">["status"];
  appliedAt: number;
};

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
  const creator = useQuery(api.creators.get, row ? { creatorId: row.creatorId } : "skip");
  const stats = useQuery(api.creators.stats, row ? { creatorId: row.creatorId } : "skip");
  const application = useQuery(
    api.applications.get,
    row ? { applicationId: row.applicationId } : "skip",
  );
  const countries = useQuery(api.countries.list, row ? {} : "skip");
  const offer = useMutation(api.applications.offer);
  const reject = useMutation(api.applications.reject);
  const labels = useCatalogLabels();
  const [pending, setPending] = useState<"accept" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(action: "accept" | "reject") {
    if (row === null) return;
    setPending(action);
    setError(null);
    try {
      if (action === "accept") await offer({ applicationId: row.applicationId });
      else await reject({ applicationId: row.applicationId });
      onOpenChange(false);
      // The row leaves the open tab, so say where it went.
      toast.success(
        <>
          <span className="font-medium text-gray-950">{row.creatorName}</span>
          {action === "accept" ? " accepted. Moved to Offers." : " rejected. Moved to Archived."}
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
  // Only a pending application still has a decision to make.
  const decidable = row?.status === "pending";

  return (
    <Modal
      open={row !== null}
      onOpenChange={onOpenChange}
      title={row?.creatorName ?? ""}
      eyebrow={joined ? `Joined ${joined}` : undefined}
      titleAddon={
        row && !decidable ? (
          <Tag tone={companyApplicationStatusTag(row.status).tone}>
            {companyApplicationStatusTag(row.status).label}
          </Tag>
        ) : undefined
      }
      className="max-w-2xl"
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
                disabled={pending !== null}
                onClick={() => void decide("reject")}
              >
                Reject Application
              </Button>
              <Button
                icon={RiCheckLine}
                disabled={pending !== null}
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
      {creator === undefined ? (
        <div className="flex justify-center py-12">
          <Spinner size={32} label="Loading applicant…" />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-3">
            <Avatar size={48} initials={getInitials(row?.creatorName ?? "")} />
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
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-body-lg font-medium text-gray-950">Application note</p>
              <p className="text-body-sm text-gray-500">
                {row?.campaignTitle} · Applied {row && formatAppliedDate(row.appliedAt)}
              </p>
            </div>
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
