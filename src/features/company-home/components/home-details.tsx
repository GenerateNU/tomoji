"use client";

import Link from "next/link";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import { SubmissionReviewModal } from "@/features/submissions/components/submission-review-modal";
import type { HomeDetailsState } from "../lib/home";
import { DetailsBoundary } from "./home-details-boundary";

/** Retrieves the existing queue row only on intent, then reuses the full round-review modal. */
function DraftDetails({
  submissionId,
  onClose,
}: {
  submissionId: Id<"submissions">;
  onClose: () => void;
}) {
  const queue = useQuery(api.submissions.listCompanyQueue, {});
  const row = queue?.rows.find((r) => r.submissionId === submissionId);
  // One modal from the first frame: it loads in place instead of swapping in after a placeholder.
  if (row || queue === undefined) return <SubmissionReviewModal row={row} onClose={onClose} />;
  return (
    <Modal
      open
      title="Review submission"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <div className="space-y-4">
        <p>This submission is no longer in the review queue.</p>
        <Button render={<Link href="/submissions" />} nativeButton={false}>
          View submissions
        </Button>
      </div>
    </Modal>
  );
}

/** Opens the existing draft review from a dashboard task. */
export function HomeDetails({
  state,
  onClose,
}: {
  state: NonNullable<HomeDetailsState>;
  onClose: () => void;
}) {
  return (
    <DetailsBoundary title="Review submission" onClose={onClose}>
      <DraftDetails submissionId={state.submissionId} onClose={onClose} />
    </DetailsBoundary>
  );
}
