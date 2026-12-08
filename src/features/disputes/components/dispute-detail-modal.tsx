"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { RiArrowRightUpLine, RiCheckLine, RiFileCopyLine } from "@remixicon/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal } from "@/components/modal";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { CreatorAvatar } from "@/components/creator-avatar";
import { disputeTitle, openedByLabel, postLabel, type DisputeView } from "../lib/dispute-labels";
import { DisputeEvidence } from "./dispute-evidence";
import { DisputeStatusTag } from "./dispute-status-tag";

// "Nov 29, 2026", as in the dispute modal design.
const createdDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** A labelled value in the summary row. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <dt className="text-body text-gray-500">{label}</dt>
      <dd className="flex min-h-8 items-center">{children}</dd>
    </div>
  );
}

/**
 * A dispute's details. Closed when `disputeId` is null. `viewer` picks the
 * other party to show: creators see the company, companies see the creator.
 * `preview` is the row that was clicked: it shows at once while `disputes.get`
 * loads, then the live result takes over.
 */
export function DisputeDetailModal({
  disputeId,
  preview,
  onClose,
  viewer = "creator",
}: {
  disputeId: Id<"disputes"> | null;
  preview?: DisputeView;
  onClose: () => void;
  viewer?: "creator" | "company";
}) {
  const live = useQuery(api.disputes.get, disputeId === null ? "skip" : { disputeId });
  const shown = live ?? (preview?._id === disputeId ? preview : undefined);
  // Keeps the last dispute on screen while the modal animates closed.
  const [last, setLast] = useState<DisputeView | undefined>(undefined);
  // Compared by ID: query results aren't guaranteed to keep their identity.
  if (shown !== undefined && shown._id !== last?._id) setLast(shown);
  const dispute = shown ?? (disputeId === null ? last : undefined);
  // While a file is open full screen, the modal steps aside so only the file shows.
  const [viewerOpen, setViewerOpen] = useState(false);

  return (
    <Modal
      open={disputeId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      titleSize="lg"
      title={dispute ? disputeTitle(dispute) : <Skeleton className="h-9 w-72" />}
      // Its own line under the title, as in the design; outside the dialog's name.
      titleAddon={
        dispute ? (
          <p className="basis-full text-body text-gray-500">Opened by {openedByLabel(dispute)}</p>
        ) : null
      }
      className={cn(
        viewer === "company" ? "sm:max-w-[50rem]" : "sm:max-w-[44rem]",
        viewerOpen && "invisible",
      )}
    >
      {dispute === undefined ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-20 w-full" />
          <span className="sr-only" role="status">
            Loading dispute…
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <dl
            className={cn(
              "flex flex-wrap gap-y-6",
              // Companies see four facts; tighter so they stay on one row.
              viewer === "company" ? "gap-x-10" : "gap-x-12",
            )}
          >
            {viewer === "company" ? (
              <Fact label="Creator">
                <CreatorName name={dispute.creatorName} pictureId={dispute.creatorPictureId} />
              </Fact>
            ) : (
              <Fact label="Company">
                <span className="text-body text-gray-950">{dispute.companyName}</span>
              </Fact>
            )}
            <Fact label="Reviewer">
              <Reviewer dispute={dispute} />
            </Fact>
            <Fact label="Date created">
              <span className="text-body text-gray-950">
                {createdDate.format(dispute._creationTime)}
              </span>
            </Fact>
            <Fact label="Status">
              <DisputeStatusTag dispute={dispute} />
            </Fact>
          </dl>
          {dispute.actionNeeded && <NextStep dispute={dispute} viewer={viewer} />}
          <Separator />
          <section aria-labelledby="dispute-description" className="flex flex-col gap-3">
            <h3 id="dispute-description" className="text-body font-medium text-gray-500">
              Dispute Description
            </h3>
            <p className="text-body whitespace-pre-line text-gray-950">{dispute.description}</p>
          </section>
          {dispute.postId && <DisputedPost postId={dispute.postId} />}
          {dispute.evidenceMediaIds?.length ? (
            <DisputeEvidence
              disputeId={dispute._id}
              mediaIds={dispute.evidenceMediaIds}
              onViewerChange={setViewerOpen}
            />
          ) : viewer === "company" ? (
            // Evidence is optional, so companies see that none was attached.
            <section aria-labelledby="dispute-evidence" className="flex flex-col gap-3">
              <h3 id="dispute-evidence" className="text-body font-medium text-gray-500">
                Evidence
              </h3>
              <p className="text-body text-gray-500">No evidence attached.</p>
            </section>
          ) : null}
          {dispute.status === "resolved" && dispute.note ? (
            <section aria-labelledby="dispute-note" className="flex flex-col gap-3">
              <h3 id="dispute-note" className="text-body font-medium text-gray-500">
                Resolution Note
              </h3>
              <p className="text-body whitespace-pre-line text-gray-950">{dispute.note}</p>
            </section>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** The post the dispute is about, when it names one, linked to X. */
function DisputedPost({ postId }: { postId: Id<"posts"> }) {
  const post = useQuery(api.posts.get, { postId });
  return (
    <section aria-labelledby="dispute-post" className="flex flex-col gap-3">
      <h3 id="dispute-post" className="text-body font-medium text-gray-500">
        Post
      </h3>
      {post === undefined ? (
        <Skeleton className="h-5 w-56" />
      ) : (
        <a
          href={post.url}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "flex w-fit items-center gap-1 rounded-xs text-body text-gray-950 underline",
            focusRing,
          )}
        >
          {postLabel(post)}
          <RiArrowRightUpLine {...iconProps} aria-hidden />
          <span className="sr-only">(opens X in a new tab)</span>
        </a>
      )}
    </section>
  );
}

/** The creator's name from the dispute itself, so opening it needs no extra lookup. */
function CreatorName({ name, pictureId }: { name?: string; pictureId?: Id<"mediaUploads"> }) {
  const label = name ?? "Unavailable creator";
  return (
    <span className="flex items-center gap-3 text-body font-medium text-gray-950">
      <CreatorAvatar name={label} mediaId={pictureId} />
      {label}
    </span>
  );
}

/**
 * What the viewer has to do once a reviewer claims the dispute. The company
 * always starts the email thread, with the reviewer on it.
 */
function NextStep({ dispute, viewer }: { dispute: DisputeView; viewer: "creator" | "company" }) {
  return (
    <section
      aria-labelledby="dispute-next-step"
      className="flex flex-col gap-2 rounded bg-gray-25 p-4"
    >
      <h3 id="dispute-next-step" className="text-body font-medium text-gray-950">
        Action needed
      </h3>
      {viewer === "company" ? (
        <>
          <p className="text-body text-gray-700">
            Email the creator and the Ohani reviewer together to sort this out. The reviewer records
            the result once you agree.
          </p>
          <ul className="flex flex-col gap-1 text-body text-gray-950">
            {dispute.creatorEmail && <EmailLine label="Creator" email={dispute.creatorEmail} />}
            {dispute.reviewerEmail && <EmailLine label="Reviewer" email={dispute.reviewerEmail} />}
          </ul>
        </>
      ) : (
        <p className="text-body text-gray-700">
          {dispute.companyName} will email you and the Ohani reviewer to sort this out. Reply on
          that thread; the reviewer records the result.
        </p>
      )}
    </section>
  );
}

function EmailLine({ label, email }: { label: string; email: string }) {
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="text-gray-500">{label}:</span>
      <a href={`mailto:${email}`} className={cn("rounded-xs underline", focusRing)}>
        {email}
      </a>
      <CopyEmailButton email={email} label={`Copy ${label.toLowerCase()} email`} />
    </li>
  );
}

/** The reviewing Ohani admin's email (with a copy button), or a dash until one claims it. */
function Reviewer({ dispute }: { dispute: DisputeView }) {
  if (!dispute.reviewerEmail) {
    return (
      <span className="text-body text-gray-400">
        <span aria-hidden>—</span>
        <span className="sr-only">No reviewer yet</span>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-2 text-body text-gray-950">
      {dispute.reviewerEmail}
      <CopyEmailButton email={dispute.reviewerEmail} label="Copy reviewer email" />
    </span>
  );
}

const COPIED_MS = 1200;

function CopyEmailButton({ email, label }: { email: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(email);
    } catch {
      // Clipboard access can be denied; the email is still on screen to select.
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_MS);
  }

  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => void copy()}
        className={cn("cursor-pointer rounded-xs p-1 text-gray-500 hover:text-gray-950", focusRing)}
      >
        {copied ? (
          <RiCheckLine {...iconProps} className="text-blue-primary" />
        ) : (
          <RiFileCopyLine {...iconProps} />
        )}
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
    </>
  );
}
