"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SubmittedVideo } from "@/features/assignments/components/submitted-video";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTime } from "@/lib/relative-time";
import type { AnalyticsPostDetails } from "../analytics/api-types";

type Submission = FunctionReturnType<typeof api.submissions.get>;
type Props = {
  campaignId: Id<"campaigns">;
  assignmentId: Id<"assignments">;
  deliverableId?: Id<"deliverables">;
  submissionId: Id<"submissions">;
  title: string;
  creator: AnalyticsPostDetails["creator"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCampaignClick: () => void;
};

const historyPageSize = 8;
const dialogClassName = "max-w-[1400px] sm:w-[calc(100%-64px)] shadow-overlay";

/** The company's read-only submission history, opened on the round linked to this post. */
export function AnalyticsAssignmentDialog(props: Props) {
  const [attempt, setAttempt] = useState(0);
  if (!props.open) return null;
  return (
    <ErrorBoundary
      key={`${props.submissionId}:${attempt}`}
      fallback={() => (
        <Modal
          open
          onOpenChange={props.onOpenChange}
          title={props.title}
          titleSize="lg"
          className={dialogClassName}
        >
          <div role="alert" className="space-y-3">
            <p>We couldn’t load this submission. It may no longer be available.</p>
            <Button onClick={() => setAttempt((value) => value + 1)}>Try again</Button>
          </div>
        </Modal>
      )}
    >
      <AssignmentDetails {...props} />
    </ErrorBoundary>
  );
}

function AssignmentDetails(props: Props) {
  const campaign = useQuery(api.campaigns.get, { campaignId: props.campaignId });
  const submission = useQuery(api.submissions.get, { submissionId: props.submissionId });
  const matchesTarget =
    submission &&
    submission.assignmentId === props.assignmentId &&
    (!props.deliverableId || submission.deliverableId === props.deliverableId);
  return (
    <Modal
      open
      onOpenChange={props.onOpenChange}
      title={props.title}
      titleSize="lg"
      breadcrumbs={[
        { label: campaign?.title ?? "Campaign", onClick: props.onCampaignClick },
        { label: props.creator.name },
      ]}
      className={dialogClassName}
    >
      {submission === undefined || campaign === undefined ? (
        <Skeleton
          className="h-80 w-full"
          role="status"
          aria-hidden={false}
          aria-label="Loading submission rounds"
        />
      ) : matchesTarget ? (
        <SubmissionRounds key={submission._id} source={submission} creator={props.creator} />
      ) : (
        <p className="text-body-sm text-gray-500">
          No submissions are available for this assignment.
        </p>
      )}
    </Modal>
  );
}

function SubmissionRounds({ source, creator }: { source: Submission; creator: Props["creator"] }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.submissions.list,
    { assignmentId: source.assignmentId, deliverableId: source.deliverableId },
    { initialNumItems: historyPageSize },
  );
  const [selected, setSelected] = useState(source._id);
  const scroller = useRef<HTMLDivElement>(null);
  const picture = useProfilePicture(creator.profilePictureMediaId ?? undefined);
  const now = useNow();
  useEffect(() => {
    const activeTab = scroller.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeTab && scroller.current) {
      scroller.current.scrollLeft = Math.max(
        0,
        activeTab.offsetLeft + activeTab.offsetWidth - scroller.current.clientWidth,
      );
    }
  }, [results.length, selected]);

  if (status === "LoadingFirstPage")
    return (
      <Skeleton
        className="h-80 w-full"
        role="status"
        aria-hidden={false}
        aria-label="Loading submission rounds"
      />
    );

  // Keep the post's exact submission visible even when it is older than the loaded page.
  const active = results.find((draft) => draft._id === selected) ?? source;
  const sourceLoaded = results.some((draft) => draft._id === source._id);
  const drafts = [...results].reverse();
  const labels = new Map(
    drafts.map((draft, index) => [
      draft._id,
      status === "Exhausted"
        ? `Round ${index + 1}`
        : index === drafts.length - 1
          ? "Latest round"
          : `Previous round ${drafts.length - 1 - index}`,
    ]),
  );
  return (
    <Tabs
      value={active._id}
      onValueChange={(value) => setSelected(value as Id<"submissions">)}
      className="gap-6"
    >
      <div ref={scroller} className="overflow-x-auto p-1 -m-1">
        <TabsList aria-label="Submission rounds" className="w-max min-w-full">
          {!sourceLoaded && <TabsTrigger value={source._id}>Post submission</TabsTrigger>}
          {drafts.map((draft) => (
            <TabsTrigger key={draft._id} value={draft._id}>
              {labels.get(draft._id)}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {(status === "CanLoadMore" || status === "LoadingMore") && (
        <div>
          <Button
            size="sm"
            variant="secondary-subtle"
            disabled={status === "LoadingMore"}
            onClick={() => loadMore(historyPageSize)}
          >
            {status === "LoadingMore" ? "Loading rounds…" : "Load earlier rounds"}
          </Button>
        </div>
      )}
      <TabsContent key={active._id} value={active._id}>
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section
            aria-label={`${labels.get(active._id) ?? "Post submission"} from ${creator.name}`}
            className="min-w-0 space-y-4 rounded-lg bg-gray-0 p-4 shadow-raised sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <PersonAvatar name={creator.name} src={picture.url} size={40} />
                <div className="min-w-0">
                  <p className="text-body font-medium wrap-anywhere">{creator.name}</p>
                  {creator.handle && (
                    <p className="text-body-sm text-gray-500 wrap-anywhere">@{creator.handle}</p>
                  )}
                </div>
              </div>
              <Badge className="shrink-0">
                {active.closedWithoutReview
                  ? "Closed"
                  : active.status === "approved"
                    ? "Approved"
                    : active.status === "changesRequested"
                      ? "Changes requested"
                      : "In review"}
              </Badge>
            </div>
            {active.caption && (
              <p className="text-body font-normal whitespace-pre-wrap wrap-anywhere">
                {active.caption}
              </p>
            )}
            {active.mediaId && (
              <SubmittedVideo key={active.mediaId} mediaId={active.mediaId} eager />
            )}
            {!active.caption && !active.mediaId && (
              <p className="text-body-sm text-gray-500">Submitted content is unavailable.</p>
            )}
          </section>
          <aside aria-label="Submission notes" className="min-w-0 space-y-4">
            {active.draftDescription && (
              <NoteCard
                author={creator.name}
                picture={picture.url}
                at={active._creationTime}
                now={now}
              >
                {active.draftDescription}
              </NoteCard>
            )}
            {active.status !== "pending" && active.reviewNote && (
              <NoteCard
                author={
                  active.reviewerType === "ai"
                    ? "Automated review"
                    : active.reviewerType === "operator"
                      ? "Operator review"
                      : "Company reviewer"
                }
                at={active.reviewedAt}
                now={now}
              >
                {active.reviewNote}
              </NoteCard>
            )}
          </aside>
        </div>
      </TabsContent>
    </Tabs>
  );
}

function PersonAvatar({ name, src, size = 24 }: { name: string; src?: string; size?: 24 | 40 }) {
  return (
    <Avatar
      size={size}
      initials={getInitials(name)}
      src={src}
      alt=""
      className="[&>*]:bg-gray-50 [&>*]:text-gray-700"
    />
  );
}

function NoteCard({
  author,
  picture,
  at,
  now,
  children,
}: {
  author: string;
  picture?: string;
  at: number;
  now: number;
  children: ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-lg bg-gray-0 p-4 shadow-raised sm:p-6">
      <div className="flex items-center gap-2 text-body-sm font-medium">
        <PersonAvatar name={author} src={picture} />
        <p className="wrap-anywhere">{author}</p>
      </div>
      <p className="text-body font-normal whitespace-pre-wrap wrap-anywhere">{children}</p>
      <p className="text-body-sm text-gray-500">
        <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
          {formatRelativeTime(at, now)}
        </time>
      </p>
    </div>
  );
}
