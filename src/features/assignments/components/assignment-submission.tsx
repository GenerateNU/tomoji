"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiFileTextLine, RiPlayFill } from "@remixicon/react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatRelativeTime } from "@/lib/relative-time";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { submissionStatusLabel } from "./assignment-status";
import { SubmissionPreview } from "./submission-preview";
import { SubmissionRejection } from "./submission-rejection";
import { SubmittedVideo } from "./submitted-video";

type Submission = FunctionReturnType<typeof api.submissions.get>;

/** Summarizes one round of drafts and opens the creator’s recorded feedback. */
export function AssignmentSubmission({
  submission,
  label,
  postUrl,
  onResubmit,
}: {
  submission: Submission;
  /** The round, e.g. "Round 2". */
  label: string;
  /** The X post made from this draft, once there is one. */
  postUrl?: string;
  onResubmit?: () => void;
}) {
  const [now] = useState(() => Date.now());

  const changesNeeded = submission.status === "changesRequested";
  const badgeTone = changesNeeded
    ? "destructive"
    : submission.status === "approved"
      ? "primary"
      : "neutral";
  const status = submission.closedWithoutReview
    ? "Closed without review"
    : changesNeeded
      ? "Changes needed"
      : submissionStatusLabel[submission.status];
  const preview = (
    <SubmissionPreview caption={submission.caption}>
      {submission.mediaId && <SubmittedVideo mediaId={submission.mediaId} eager />}
    </SubmissionPreview>
  );

  return (
    <Dialog>
      <DialogTrigger
        aria-label={`${label}, ${status}. ${changesNeeded ? "View comments" : "View submission"}`}
        className={cn(
          "flex w-full cursor-pointer items-center gap-4 rounded-lg bg-gray-0 p-4 text-left shadow-page transition-shadow hover:shadow-overlay",
          focusRing,
        )}
      >
        <SubmissionThumbnail mediaId={submission.mediaId} />
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-body font-medium break-words text-gray-950">{label}</span>
            <Badge size="md" tone={badgeTone}>
              {status}
            </Badge>
          </span>
          {submission.caption && (
            <span className="line-clamp-1 text-body-sm text-gray-700">{submission.caption}</span>
          )}
          <time
            className="text-body-sm text-gray-500"
            dateTime={new Date(submission._creationTime).toISOString()}
          >
            Submitted {formatRelativeTime(submission._creationTime, now)}
          </time>
        </span>
      </DialogTrigger>
      <DialogContent
        className={cn(
          "[align-content:safe_center] overflow-y-auto shadow-page",
          // Feedback sits beside the draft and needs the room; the plain details fit a compact dialog.
          changesNeeded
            ? "min-h-[min(79.4dvh,780px)] max-w-[1186px] px-5 py-14"
            : "max-w-[526px] px-5 py-10 sm:px-10",
        )}
        overlayClassName="bg-gray-950/20 backdrop-blur-[2px]"
      >
        <DialogTitle className="sr-only">
          {changesNeeded ? "Submission comments" : "Submission details"}
        </DialogTitle>
        {changesNeeded ? (
          <>
            <DialogDescription className="sr-only">Review feedback on your draft</DialogDescription>
            <SubmissionRejection submission={submission} preview={preview}>
              {onResubmit && (
                <DialogClose render={<Button type="button" />} onClick={onResubmit}>
                  Resubmit
                </DialogClose>
              )}
              <DialogClose render={<Button type="button" variant="secondary-ghost" />}>
                Not now
              </DialogClose>
            </SubmissionRejection>
          </>
        ) : (
          <div className="mx-auto w-full max-w-[446px] space-y-5">
            {preview}
            <div className="space-y-3 rounded-lg bg-gray-0 p-5 shadow-raised">
              <DialogDescription className="text-gray-950">{status}</DialogDescription>
              {submission.status !== "pending" && submission.reviewNote && (
                <p className="text-body-sm break-words whitespace-pre-wrap text-gray-700">
                  {submission.reviewNote}
                </p>
              )}
              <p className="text-body-sm break-words whitespace-pre-wrap text-gray-700">
                {submission.draftDescription}
              </p>
              {postUrl && (
                <a
                  href={postUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={cn("text-body-sm font-medium text-primary underline", focusRing)}
                >
                  View post on X
                </a>
              )}
            </div>
            <DialogClose
              render={
                <Button type="button" size="sm" variant="secondary-ghost" className="w-full" />
              }
            >
              Close
            </DialogClose>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** A still of the submitted video, or a document icon for a caption-only draft. */
function SubmissionThumbnail({ mediaId }: { mediaId?: Id<"mediaUploads"> }) {
  const getVideoUrl = useAction(api.media.getVideoUrl);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!mediaId) return;
    let stale = false;
    void getVideoUrl({ mediaId }).then(
      (result) => !stale && setUrl(result.url),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [getVideoUrl, mediaId]);
  if (!mediaId)
    return (
      <span className="grid aspect-video w-24 shrink-0 sm:w-36 place-items-center rounded-lg bg-gray-50 text-gray-500">
        <RiFileTextLine aria-hidden className="size-6" />
      </span>
    );
  return (
    <span className="relative grid aspect-video w-24 shrink-0 sm:w-36 place-items-center overflow-hidden rounded-lg bg-gray-950">
      {url && (
        <video
          aria-hidden
          src={`${url}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          className="absolute inset-0 size-full object-cover"
        />
      )}
      <span className="relative grid size-10 place-items-center rounded-full bg-gray-950/60 text-gray-0">
        <RiPlayFill aria-hidden className="size-5" />
      </span>
    </span>
  );
}
