"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Modal } from "@/components/modal";
import { CompanyAvatar, getInitials } from "@/components/ui/avatar";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { assignmentQueue, AssignmentsView } from "./assignments-view";
import { AssignmentExamples } from "./assignment-examples";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { RequireAccount } from "@/features/users/components/require-account";
import { AssignmentSubmission } from "./assignment-submission";
import { DeliverableSubmissions } from "./deliverable-submissions";

type AssignmentDetails = NonNullable<FunctionReturnType<typeof api.assignments.getMineDetails>>;
type PostView = FunctionReturnType<typeof api.posts.list>["page"][number];

/** Opens the assignment workspace after the creator's account is resolved. */
type AssignmentSelection = {
  assignmentId: string;
  status?: string;
  task?: string;
  deliverable?: string;
};

export function AssignmentDetailView(selection: AssignmentSelection) {
  const { assignmentId, task } = selection;
  const status = selection.status ?? (task === "post" ? "approved" : undefined);
  return (
    <>
      <AssignmentsView stage="post" status={status} />
      <RequireAccount
        role="creator"
        next={`/assignments/${assignmentId}`}
        wrongRole="Assignments are available to creators."
      >
        <AssignmentDetail {...selection} status={status} />
      </RequireAccount>
    </>
  );
}

/** Displays the assignment in a modal above the assignments table. */
function AssignmentDetail({ assignmentId, status, task, deliverable }: AssignmentSelection) {
  const back = `/assignments?status=${assignmentQueue(status)}`;
  const router = useRouter();
  const details = useQuery(api.assignments.getMineDetails, { assignmentId });
  const logo = useCompanyLogo(details?.companyPictureId);
  const [draftTarget, setDraftTarget] = useState(task === "draft" ? deliverable : undefined);
  const [postTarget, setPostTarget] = useState(task === "post" ? deliverable : undefined);
  const published = useQuery(
    api.posts.list,
    details
      ? { assignmentId: details.assignment._id, paginationOpts: { cursor: null, numItems: 12 } }
      : "skip",
  );
  const postsBySubmission = new Map(published?.page.map((post) => [post.submissionId, post]));
  const deliverables = details?.deliverables;
  const onlyDeliverable = deliverables?.length === 1 ? deliverables[0] : undefined;
  const footerDraft =
    details?.assignment.status === "active" &&
    onlyDeliverable &&
    (!onlyDeliverable.latest || onlyDeliverable.latest.status === "changesRequested")
      ? onlyDeliverable
      : undefined;
  // An approved draft's next step is its X post, until that post is verified.
  const footerPost =
    details?.assignment.status === "active" &&
    published !== undefined &&
    onlyDeliverable?.latest?.status === "approved" &&
    !postsBySubmission.get(onlyDeliverable.latest._id)?.isVerified
      ? onlyDeliverable
      : undefined;
  const assignedOn =
    details &&
    new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
      details.assignment._creationTime,
    );
  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) router.replace(back);
      }}
      titleSize="lg"
      initialFocus={false}
      title={
        details === undefined ? (
          <Skeleton className="h-8 w-80" />
        ) : (
          (details?.deliverables[0]?.title ?? details?.title ?? "Assignment unavailable")
        )
      }
      breadcrumbs={
        details
          ? [
              ...(details.companyName
                ? [
                    {
                      label: details.companyName,
                      avatar: (
                        <CompanyAvatar
                          size={24}
                          src={logo.url}
                          initials={getInitials(details.companyName)}
                        />
                      ),
                    },
                  ]
                : []),
              ...(details.title ? [{ label: details.title }] : []),
            ]
          : [{ label: <Skeleton className="h-5 w-40" /> }]
      }
      subtitle={
        assignedOn && <p className="text-body text-gray-500">Assigned to you on {assignedOn}</p>
      }
      footer={
        footerDraft ? (
          <Button type="button" onClick={() => setDraftTarget(footerDraft._id)}>
            {footerDraft.latest ? "Resubmit" : "Start submission"}
          </Button>
        ) : (
          footerPost && (
            <Button type="button" onClick={() => setPostTarget(footerPost._id)}>
              {footerPost.latest && postsBySubmission.has(footerPost.latest._id)
                ? "Check post"
                : "Submit post"}
            </Button>
          )
        )
      }
      className="max-h-[calc(100dvh-32px)] sm:max-w-[818px] data-nested-dialog-open:opacity-0"
    >
      {details === undefined && (
        <Skeleton aria-label="Loading assignment" className="h-48 w-full" />
      )}
      {details === null && (
        <Link href={back} className="text-body-sm underline">
          All assignments
        </Link>
      )}
      {details && (
        <AssignmentWorkspace
          details={details}
          draftTarget={draftTarget}
          setDraftTarget={setDraftTarget}
          postTarget={postTarget}
          setPostTarget={setPostTarget}
          postsBySubmission={postsBySubmission}
          postsLoading={published === undefined}
        />
      )}
    </Modal>
  );
}

/** Shows each deliverable's rounds, then the brief and its examples. */
function AssignmentWorkspace({
  details,
  draftTarget,
  setDraftTarget,
  postTarget,
  setPostTarget,
  postsBySubmission,
  postsLoading,
}: {
  details: AssignmentDetails;
  draftTarget?: string;
  setDraftTarget: (target: string | undefined) => void;
  postTarget?: string;
  setPostTarget: (target: string | undefined) => void;
  postsBySubmission: Map<Id<"submissions">, PostView>;
  postsLoading: boolean;
}) {
  const { assignment, brief, deliverables } = details;
  const active = assignment.status === "active";
  const multiple = deliverables.length > 1;
  return (
    <div className="flex flex-col gap-6">
      {(multiple || deliverables.some(({ latest }) => latest)) && (
        <Section title="Your submissions">
          <div className="flex flex-col gap-6">
            {deliverables.map(({ _id, title, latest }) => {
              // One footer can't choose between deliverables, so each gets its own next step.
              const post = latest && postsBySubmission.get(latest._id);
              const next =
                !multiple || !active || postsLoading
                  ? undefined
                  : !latest || latest.status === "changesRequested"
                    ? {
                        label: latest ? "Resubmit" : "Start submission",
                        open: () => setDraftTarget(_id),
                      }
                    : latest.status === "approved" && !post?.isVerified
                      ? {
                          label: post ? "Check post" : "Submit post",
                          open: () => setPostTarget(_id),
                        }
                      : undefined;
              return (
                <div key={_id} className="flex flex-col gap-3">
                  {multiple && (
                    <h4 className="text-body font-medium break-words text-gray-950">{title}</h4>
                  )}
                  {latest && (
                    <SubmissionRounds
                      assignmentId={assignment._id}
                      deliverableId={_id}
                      postsBySubmission={postsBySubmission}
                      onResubmit={active ? () => setDraftTarget(_id) : undefined}
                    />
                  )}
                  {next && (
                    <Button type="button" size="sm" className="self-start" onClick={next.open}>
                      {next.label}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </Section>
      )}
      <Section title="Content requirements">
        {brief ? (
          <p className="text-body break-words whitespace-pre-wrap text-gray-950">
            {brief.description}
          </p>
        ) : (
          <p className="text-body text-gray-500">Brief unavailable.</p>
        )}
      </Section>
      {deliverables.map(
        ({ _id, title, exampleMediaIds }) =>
          !!exampleMediaIds?.length && (
            <AssignmentExamples
              key={_id}
              deliverableId={_id}
              mediaIds={exampleMediaIds}
              title={multiple ? `Example videos · ${title}` : undefined}
            />
          ),
      )}
      {/* Composer and post dialogs, opened from the footer or a deliverable's next step. */}
      {deliverables.map(({ _id, title, latest }) => (
        <DeliverableSubmissions
          key={_id}
          assignmentId={assignment._id}
          opportunityId={assignment.opportunityId}
          deliverableId={_id}
          assignmentTitle={title}
          usesAiReview={assignment.usesAiReview}
          composing={draftTarget === _id}
          onComposingChange={(open) => setDraftTarget(open ? _id : undefined)}
          posting={postTarget === _id}
          onPostingChange={(open) => setPostTarget(open ? _id : undefined)}
          submissionId={latest?._id}
          post={latest ? postsBySubmission.get(latest._id) : undefined}
          postsLoading={postsLoading}
          active={active}
        />
      ))}
    </div>
  );
}

/** Every round of one deliverable, newest first, as in the prototype. */
function SubmissionRounds({
  assignmentId,
  deliverableId,
  postsBySubmission,
  onResubmit,
}: {
  assignmentId: Id<"assignments">;
  deliverableId: Id<"deliverables">;
  postsBySubmission: Map<Id<"submissions">, PostView>;
  onResubmit?: () => void;
}) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.submissions.list,
    { assignmentId, deliverableId },
    { initialNumItems: 10 },
  );
  if (status === "LoadingFirstPage")
    return <Skeleton aria-label="Loading submissions" className="h-28 w-full" />;
  // Round numbers are only known once every earlier round has loaded.
  const counted = status === "Exhausted";
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3">
        {results.map((submission, index) => (
          <li key={submission._id}>
            <AssignmentSubmission
              submission={submission}
              label={counted ? `Round ${results.length - index}` : "Submission"}
              postUrl={postsBySubmission.get(submission._id)?.url}
              onResubmit={index === 0 ? onResubmit : undefined}
            />
          </li>
        ))}
      </ul>
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <Button
          type="button"
          size="sm"
          variant="secondary-ghost"
          className="self-start"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(10)}
        >
          Show earlier rounds
        </Button>
      )}
    </div>
  );
}

/** A labeled block of the assignment modal. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body-sm font-medium text-gray-500">{title}</h3>
      {children}
    </section>
  );
}
