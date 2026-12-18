"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { SelectField } from "@/components/select-field";
import { TextAreaField } from "@/components/text-area-field";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { DisputeEvidence } from "@/features/disputes/components/dispute-evidence";
import { DisputeStatusTag } from "@/features/disputes/components/dispute-status-tag";
import { disputeTitle, formatDisputeDate } from "@/features/disputes/lib/dispute-labels";
import { errorMessage, errorReason } from "@/lib/errors";
import { cn } from "@/lib/utils";

type Outcome = "approved" | "denied" | "closed";

const OUTCOMES = [
  { value: "approved", label: "Approved — in the opener's favor" },
  { value: "denied", label: "Denied" },
  { value: "closed", label: "Closed — settled with no ruling" },
];

function isOutcome(value: string | null): value is Outcome {
  return value === "approved" || value === "denied" || value === "closed";
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <dt className="text-body font-medium text-gray-500">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const DISPUTE_ERRORS: Record<string, string> = {
  already_resolved: "This dispute was resolved while you had it open.",
  not_reviewer: "Another admin took over this dispute. Claim it again to resolve it.",
};

/**
 * A dispute as Ohani sees it. Any admin can claim an open dispute, taking it
 * over from whoever had it; only its reviewer can resolve it.
 */
export function OperatorDisputeModal({
  disputeId,
  onClose,
}: {
  disputeId: Id<"disputes"> | null;
  onClose: () => void;
}) {
  const dispute = useQuery(api.disputes.get, disputeId === null ? "skip" : { disputeId });
  const claim = useMutation(api.disputes.claim);
  const resolve = useMutation(api.disputes.resolve);

  const [outcome, setOutcome] = useState<Outcome>("approved");
  const [viewerOpen, setViewerOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);

  const open = dispute?.status === "open";
  // `actionNeeded` is true for an operator only while they review it.
  const isReviewer = open && dispute.actionNeeded;

  function reset() {
    setOutcome("approved");
    setNote("");
  }

  function close() {
    if (pending) return;
    onClose();
    reset();
  }

  async function run(action: () => Promise<unknown>, success: string, done: boolean) {
    if (pending) return;
    setPending(true);
    try {
      await action();
      toast.success(success);
      if (done) {
        onClose();
        reset();
      }
    } catch (error) {
      const reason = errorReason(error);
      toast.error((reason && DISPUTE_ERRORS[reason]) ?? errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  function claimIt() {
    if (disputeId === null) return;
    void run(() => claim({ disputeId }), "You're now reviewing this dispute.", false);
  }

  function resolveIt() {
    if (disputeId === null) return;
    void run(
      () => resolve({ disputeId, outcome, note: note.trim() || undefined }),
      `Dispute ${outcome}.`,
      true,
    );
  }

  return (
    <Modal
      open={disputeId !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      titleSize="lg"
      title={dispute ? disputeTitle(dispute) : <Skeleton className="h-9 w-72" />}
      titleAddon={dispute ? <DisputeStatusTag dispute={dispute} /> : null}
      className={cn("sm:max-w-[44rem]", viewerOpen && "invisible")}
      footer={
        open && (
          <>
            <Button variant="secondary-subtle" disabled={pending} onClick={close}>
              Cancel
            </Button>
            {isReviewer ? (
              <Button disabled={pending} onClick={resolveIt}>
                {pending ? "Saving…" : "Resolve dispute"}
              </Button>
            ) : (
              <Button disabled={pending} onClick={claimIt}>
                {pending ? "Claiming…" : dispute.reviewerEmail ? "Take over" : "Claim dispute"}
              </Button>
            )}
          </>
        )
      }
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
          <dl className="flex flex-wrap gap-x-8 gap-y-4">
            <Fact label="Company">
              <Tag size="md">{dispute.companyName}</Tag>
            </Fact>
            <Fact label="Opened by">
              <Tag size="md">
                {dispute.openedByRole === "creator"
                  ? "Creator"
                  : dispute.openedByRole === "company"
                    ? "Company"
                    : "Ohani"}
              </Tag>
            </Fact>
            <Fact label="Date created">
              <Tag size="md">{formatDisputeDate(dispute._creationTime)}</Tag>
            </Fact>
            <Fact label="Reviewer">
              <Tag size="md">{dispute.reviewerEmail ?? "Unclaimed"}</Tag>
            </Fact>
            {dispute.creatorEmail && (
              <Fact label="Creator email">
                <Tag size="md">{dispute.creatorEmail}</Tag>
              </Fact>
            )}
          </dl>
          <Separator />
          <section className="flex flex-col gap-3">
            <h3 className="text-body font-medium text-gray-500">Dispute description</h3>
            <p className="text-body-sm whitespace-pre-line text-gray-950">{dispute.description}</p>
          </section>

          {dispute.evidenceMediaIds?.length ? (
            <DisputeEvidence
              disputeId={dispute._id}
              mediaIds={dispute.evidenceMediaIds}
              onViewerChange={setViewerOpen}
            />
          ) : (
            <section aria-labelledby="dispute-evidence" className="flex flex-col gap-3">
              <h3 id="dispute-evidence" className="text-body font-medium text-gray-500">
                Evidence
              </h3>
              <p className="text-body-sm text-gray-500">No evidence attached.</p>
            </section>
          )}

          {dispute.status === "resolved" && dispute.note && (
            <section className="flex flex-col gap-3">
              <h3 className="text-body font-medium text-gray-500">Resolution note</h3>
              <p className="text-body-sm whitespace-pre-line text-gray-950">{dispute.note}</p>
            </section>
          )}

          {open && !isReviewer && (
            <p className="text-body-sm text-gray-500">
              {dispute.reviewerEmail
                ? `${dispute.reviewerEmail} is reviewing this. Take it over to resolve it yourself.`
                : "Claim this dispute to review it. Both sides see your email, and the company emails you and the creator."}
            </p>
          )}

          {isReviewer && (
            <>
              <Separator />
              <section className="flex flex-col gap-4">
                <h3 className="text-body font-medium text-gray-950">Resolve this dispute</h3>
                <p className="text-body-sm text-gray-500">
                  Record the result once the two sides settle it over email. Resolving is final.
                </p>
                <SelectField
                  label="Result"
                  options={OUTCOMES}
                  value={outcome}
                  onValueChange={(value) => {
                    if (isOutcome(value)) setOutcome(value);
                  }}
                />
                <TextAreaField
                  label="Note"
                  rows={4}
                  placeholder="Optional context for both sides."
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </section>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
