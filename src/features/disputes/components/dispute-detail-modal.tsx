"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState, type ReactNode } from "react";
import { Modal } from "@/components/modal";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CreatorCell } from "@/features/company-opportunities/modal/creator-cell";
import { disputeTitle } from "../lib/dispute-labels";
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
 */
export function DisputeDetailModal({
  disputeId,
  onClose,
  viewer = "creator",
}: {
  disputeId: Id<"disputes"> | null;
  onClose: () => void;
  viewer?: "creator" | "company";
}) {
  const dispute = useQuery(api.disputes.get, disputeId === null ? "skip" : { disputeId });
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
      className={cn("sm:max-w-[44rem]", viewerOpen && "invisible")}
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
          <dl className="flex flex-wrap gap-x-16 gap-y-6">
            {viewer === "company" ? (
              <Fact label="Creator">
                <CreatorCell creatorId={dispute.creatorId} />
              </Fact>
            ) : (
              <Fact label="Company">
                <span className="text-body text-gray-950">{dispute.companyName}</span>
              </Fact>
            )}
            <Fact label="Date created">
              <span className="text-body text-gray-950">
                {createdDate.format(dispute._creationTime)}
              </span>
            </Fact>
            <Fact label="Status">
              <DisputeStatusTag dispute={dispute} />
            </Fact>
          </dl>
          <Separator />
          <section aria-labelledby="dispute-description" className="flex flex-col gap-3">
            <h3 id="dispute-description" className="text-body font-medium text-gray-500">
              Dispute Description
            </h3>
            <p className="text-body whitespace-pre-line text-gray-950">{dispute.description}</p>
          </section>
          {dispute.evidenceMediaIds?.length ? (
            <DisputeEvidence
              disputeId={dispute._id}
              mediaIds={dispute.evidenceMediaIds}
              onViewerChange={setViewerOpen}
            />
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
