"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import {
  RiCakeLine,
  RiCheckLine,
  RiCloseLine,
  RiExternalLinkLine,
  RiFlagLine,
  RiGithubFill,
  RiLinkedinBoxFill,
  RiTranslate2,
  RiUserLine,
} from "@remixicon/react";
import { Modal } from "@/components/modal";
import { Spinner } from "@/components/spinner";
import { StatTile } from "@/components/stat-tile";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useCatalogLabels } from "../hooks/use-catalog-labels";
import { FOLLOWER_RANGES } from "@/features/company-opportunities/lib/opportunity-form";
import { errorMessage, errorReason } from "@/lib/errors";
import { focusRing } from "@/lib/styles";
import { iconProps, type IconComponent } from "@/lib/icons";
import { cn } from "@/lib/utils";

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
  campaignTitle: string;
  status: Doc<"applications">["status"];
  appliedAt: number;
};

function Fact({ icon: Icon, value }: { icon: IconComponent; value: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm text-gray-700">
      <Icon {...iconProps} className="shrink-0 text-gray-500" />
      <span className="truncate">{value}</span>
    </span>
  );
}

function Chips({ label, values }: { label: string; values: string[] }) {
  if (values.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body-sm text-gray-500">{label}</p>
      <ul className="flex flex-wrap gap-2">
        {values.map((value) => (
          <li key={value} className="rounded-sm bg-gray-50 px-2 py-1.5 text-body-sm text-gray-700">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SocialIcon({
  icon: Icon,
  label,
  href,
}: {
  icon: IconComponent;
  label: string;
  href: string;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={label}
      className={cn(
        "flex size-8 items-center justify-center rounded-sm bg-blue-subtle text-blue-primary transition-opacity hover:opacity-80",
        focusRing,
      )}
    >
      <Icon {...iconProps} size={18} aria-hidden />
      <span className="sr-only">{label}</span>
    </a>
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
  const creator = useQuery(api.creators.get, row ? { creatorId: row.creatorId } : "skip");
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
    } catch (caught) {
      setError(decisionError(caught));
    } finally {
      setPending(null);
    }
  }

  const country = countries?.find((entry) => entry.code === creator?.countryOfResidence);
  const followers = FOLLOWER_RANGES.find((range) => range.value === creator?.followerRange);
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
              {creator.age !== undefined && <Fact icon={RiCakeLine} value={String(creator.age)} />}
              {country && <Fact icon={RiFlagLine} value={country.name} />}
              {creator.languages.length > 0 && (
                <Fact
                  icon={RiTranslate2}
                  value={creator.languages.map(labels.language).join(", ")}
                />
              )}
            </div>
          </div>

          {followers && (
            <StatTile
              icon={<RiUserLine {...iconProps} />}
              label="Followers"
              value={followers.label}
            />
          )}

          <div className="grid gap-6 sm:grid-cols-2">
            <Chips label="Niches" values={creator.niches.map(labels.niche)} />
            <Chips label="Skills" values={creator.skills.map(labels.skill)} />
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-body-sm text-gray-500">Social links</p>
            <div className="flex flex-wrap items-center gap-2">
              {creator.githubLink && (
                <SocialIcon icon={RiGithubFill} label="GitHub" href={creator.githubLink} />
              )}
              {creator.linkedinLink && (
                <SocialIcon icon={RiLinkedinBoxFill} label="LinkedIn" href={creator.linkedinLink} />
              )}
              {creator.additionalLinks.map((link) => (
                <a
                  key={link}
                  href={link}
                  target="_blank"
                  rel="noreferrer noopener"
                  className={cn(
                    "flex items-center gap-1.5 rounded-sm bg-blue-subtle px-2 py-1.5 text-body-sm text-blue-primary transition-opacity hover:opacity-80",
                    focusRing,
                  )}
                >
                  <RiExternalLinkLine {...iconProps} size={14} aria-hidden />
                  <span className="max-w-48 truncate">{link}</span>
                </a>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-body-lg font-medium text-gray-950">Application note</p>
              <p className="text-body-sm text-gray-500">
                {row?.campaignTitle} · Applied{" "}
                {row && new Date(row.appliedAt).toLocaleDateString("en-US")}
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
