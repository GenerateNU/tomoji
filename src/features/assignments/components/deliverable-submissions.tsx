"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { DraftComposer } from "./draft-composer";
import { PublishedPost } from "./published-post";

/** What `posts.list` serves, which omits the document's internal earnings bookkeeping. */
type PostView = FunctionReturnType<typeof api.posts.list>["page"][number];

type Props = {
  assignmentId: Id<"assignments">;
  opportunityId: Id<"opportunities">;
  deliverableId: Id<"deliverables">;
  assignmentTitle: string;
  usesAiReview: boolean;
  composing: boolean;
  onComposingChange: (open: boolean) => void;
  posting: boolean;
  onPostingChange: (open: boolean) => void;
  submissionId?: Id<"submissions">;
  active: boolean;
  post?: PostView;
  postsLoading: boolean;
};

/** Holds the draft composer and post dialogs for one deliverable; the modal opens them. */
export function DeliverableSubmissions({
  assignmentId,
  opportunityId,
  deliverableId,
  assignmentTitle,
  usesAiReview,
  composing,
  onComposingChange,
  posting,
  onPostingChange,
  submissionId,
  active,
  post,
  postsLoading,
}: Props) {
  const latest = useQuery(api.submissions.get, submissionId ? { submissionId } : "skip");
  const [revising, setRevising] = useState<Id<"submissions">>();
  const [reviewId, setReviewId] = useState<Id<"submissions">>();
  const [draftInFlight, setDraftInFlight] = useState(false);
  const [submittedFrom, setSubmittedFrom] = useState<Id<"submissions"> | null>();
  const rejectedDraft = useQuery(
    api.submissions.get,
    revising ? { submissionId: revising } : "skip",
  );
  const previous = revising ? rejectedDraft : latest;
  const rejectedSubmission = previous?.status === "changesRequested" ? previous : undefined;
  const busy = submissionId !== undefined && latest === undefined;
  const canSubmit =
    active &&
    !busy &&
    submittedFrom !== (submissionId ?? null) &&
    (!latest || latest.status === "changesRequested");

  function closeComposer() {
    setReviewId(undefined);
    setRevising(undefined);
    onComposingChange(false);
  }

  return (
    <div className="space-y-3 empty:hidden">
      {/* The round cards above show loading; nothing here until the post is known. */}
      {latest?.status === "approved" && !postsLoading && (
        <PublishedPost
          key={latest._id}
          submissionId={latest._id}
          caption={latest.caption}
          open={posting}
          onOpenChange={onPostingChange}
          post={post}
          active={active}
          mediaId={latest.mediaId}
        />
      )}
      {(canSubmit || draftInFlight || reviewId || revising) && (
        <Dialog
          open={composing}
          onOpenChange={(next) => {
            if (draftInFlight) return;
            if (!next) closeComposer();
            else if (canSubmit) onComposingChange(true);
          }}
          disablePointerDismissal
        >
          <DialogContent
            className="max-w-[1186px] gap-0 overflow-y-auto rounded-lg shadow-page"
            overlayClassName="bg-gray-950/20 backdrop-blur-[2px]"
            showCloseButton={false}
          >
            {revising && !rejectedDraft ? (
              <Skeleton aria-label="Loading draft" className="m-8 h-24" />
            ) : (
              <DraftComposer
                key={revising ?? "draft"}
                assignmentId={assignmentId}
                opportunityId={opportunityId}
                deliverableId={deliverableId}
                assignmentTitle={assignmentTitle}
                usesAiReview={usesAiReview}
                previous={rejectedSubmission}
                reviewId={reviewId}
                onCancel={closeComposer}
                onRevise={(id) => {
                  setReviewId(undefined);
                  setRevising(id);
                }}
                onBusyChange={setDraftInFlight}
                onSubmitted={(id) => {
                  setSubmittedFrom(submissionId ?? null);
                  if (usesAiReview) setReviewId(id);
                  else closeComposer();
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
