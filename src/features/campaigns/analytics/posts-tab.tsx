"use client";

import { useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
// Company page retries remount its boundary; retaining a failed cached read would prevent recovery.
// eslint-disable-next-line no-restricted-imports
import { useQuery as useUncachedQuery } from "convex/react";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { AnalyticsLoading, AnalyticsPartial } from "./analytics-shared";
import { RiSearchLine } from "@remixicon/react";
import { SelectField } from "@/components/select-field";
import { TextField } from "@/components/text-field";
import { CreatorAvatar } from "@/components/creator-avatar";
import { VideoThumbnail } from "@/features/assignments/components/video-thumbnail";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { AnalyticsPostDetail } from "./analytics-post-detail";
import { formatMetric, formatAmount } from "./data";
import type { AnalyticsPostRow, AnalyticsOverview } from "./api-types";
import type { CompanyAnalyticsPostRow } from "@convex/models/companyAnalyticsValidators";

type SortColumn =
  | "assignment"
  | "creator"
  | "opportunity"
  | "campaign"
  | "postedAt"
  | "views"
  | "spent";
type SortDirection = "ascending" | "descending";
type PostsOverview = Pick<AnalyticsOverview, "postCount" | "creators" | "currency">;
type SharedPostRow = AnalyticsPostRow & { campaign?: CompanyAnalyticsPostRow["campaign"] };
type PostsScope =
  | { kind: "campaign"; campaignId: Id<"campaigns"> }
  | { kind: "company"; campaignId?: Id<"campaigns">; from: number | null; to?: number };

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Each page is scoped, filtered and sorted by the backend; campaign totals come from overview. */
export function PostsTab({
  campaignId,
  overview,
  now,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
  now: number;
}) {
  return (
    <AnalyticsPostsTab scope={{ kind: "campaign", campaignId }} overview={overview} now={now} />
  );
}

/** Shares the campaign table and detail dialog while reading one company-scoped page. */
export function CompanyPostsTab({
  campaignId,
  from,
  to,
  overview,
  now,
}: {
  campaignId?: Id<"campaigns">;
  from: number | null;
  to?: number;
  overview: PostsOverview;
  now: number;
}) {
  return (
    <AnalyticsPostsTab
      scope={{ kind: "company", campaignId, from, to }}
      overview={overview}
      now={now}
    />
  );
}

function AnalyticsPostsTab({
  scope,
  overview: data,
  now,
}: {
  scope: PostsScope;
  overview: PostsOverview;
  now: number;
}) {
  const [search, setSearch] = useState("");
  // Match the server's normalization before checking its search limit.
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const debouncedSearch = useDebouncedValue(normalizedSearch);
  const searchError =
    normalizedSearch.length > 200 ? "Search must be 200 characters or fewer." : undefined;
  const [creatorId, setCreatorId] = useState("all");
  const [sort, setSort] = useState<{
    column: SortColumn;
    direction: SortDirection;
  }>({
    column: "postedAt",
    direction: "descending",
  });
  const [selectedPost, setSelectedPost] = useState<SharedPostRow | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const lastTrigger = useRef<HTMLButtonElement>(null);
  const creators = data.creators.map((creator) => ({
    value: creator.id,
    label: creator.name,
  }));
  const queryArgs = {
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(creatorId !== "all" ? { creatorId: creatorId as Id<"creators"> } : {}),
    direction: sort.direction === "ascending" ? ("asc" as const) : ("desc" as const),
  };
  const resetKey = JSON.stringify([scope, queryArgs, sort.column]);
  const [pagination, setPagination] = useState<{
    key: string;
    cursors: (string | null)[];
    index: number;
  }>({ key: "", cursors: [null], index: 0 });
  const position =
    pagination.key === resetKey ? pagination : { key: resetKey, cursors: [null], index: 0 };
  // Retain page metadata (matched count / partial results) alongside opaque cursor pagination.
  const invalidSearch = Boolean(searchError) || debouncedSearch.length > 200;
  const paginationOpts = { numItems: 20, cursor: position.cursors[position.index] };
  const campaignResult = useQuery(
    api.campaignAnalytics.listPosts,
    scope.kind !== "campaign" || invalidSearch
      ? "skip"
      : {
          ...queryArgs,
          campaignId: scope.campaignId,
          sort: sort.column === "campaign" ? "opportunity" : sort.column,
          paginationOpts,
        },
  );
  const companyResult = useUncachedQuery(
    api.companyAnalytics.listPosts,
    scope.kind !== "company" || invalidSearch
      ? "skip"
      : {
          ...queryArgs,
          campaignId: scope.campaignId,
          from: scope.from,
          ...(scope.to === undefined ? {} : { to: scope.to }),
          sort: sort.column === "opportunity" ? "campaign" : sort.column,
          paginationOpts,
        },
  );
  const result = scope.kind === "company" ? companyResult : campaignResult;
  const posts = result?.page ?? [];
  const searching = normalizedSearch !== debouncedSearch;
  const loading = !searchError && (result === undefined || searching);
  const groupColumn = scope.kind === "company" ? "campaign" : "opportunity";
  const groupTitle = (post: SharedPostRow) =>
    scope.kind === "company"
      ? (post.campaign?.title ?? "Unavailable campaign")
      : post.opportunity.title;
  const tableTitle = scope.kind === "company" ? "Company posts" : "Campaign posts";
  const selectedCampaignId =
    scope.kind === "campaign" ? scope.campaignId : selectedPost?.campaign?.id;

  function resetPagination() {
    setPagination({ key: "", cursors: [null], index: 0 });
  }

  function sortBy(column: SortColumn) {
    resetPagination();
    setSort((current) => ({
      column,
      direction:
        current.column === column && current.direction === "ascending" ? "descending" : "ascending",
    }));
  }

  function openDetails(post: SharedPostRow, trigger: HTMLButtonElement | null) {
    lastTrigger.current = trigger;
    setSelectedPost(post);
    setDetailsOpen(true);
  }

  function resetFilters() {
    resetPagination();
    setSearch("");
    setCreatorId("all");
  }

  function columnSort(column: SortColumn) {
    return sort.column === column ? sort.direction : "unsorted";
  }

  if (data.postCount === 0) {
    return (
      <div role="status" className="flex flex-col items-center gap-1 py-8 text-center">
        <h3 className="text-body-lg font-medium text-gray-950">No posts yet</h3>
        <p className="text-body-sm text-gray-500">
          Posts show up here once creators publish their approved submissions.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
        <TextField
          aria-label="Search creators or posts"
          type="search"
          placeholder="Search creators or posts"
          icon={RiSearchLine}
          value={search}
          error={searchError}
          onChange={(event) => {
            setSearch(event.target.value);
            resetPagination();
          }}
          className="min-w-0 sm:w-100"
        />
        <SelectField
          label="Creator"
          options={[{ value: "all", label: "All creators" }, ...creators]}
          value={creatorId}
          onValueChange={(value) => {
            setCreatorId(value ?? "all");
            resetPagination();
          }}
          className="min-w-0 sm:w-50 sm:shrink-0 [&>label]:sr-only"
        />
      </div>

      <TableCard
        bare
        hideTitle
        data-analytics-table="posts"
        title={tableTitle}
        count={result?.totalCount ?? 0}
        className="min-w-0 [&_table]:min-w-[960px]"
      >
        <TableHeader>
          <TableHead
            className="w-[22%]"
            sort={columnSort("assignment")}
            onSort={() => sortBy("assignment")}
          >
            Assignment
          </TableHead>
          <TableHead
            className="w-[20%]"
            sort={columnSort("creator")}
            onSort={() => sortBy("creator")}
          >
            Creator
          </TableHead>
          <TableHead
            className="w-[22%]"
            sort={columnSort(groupColumn)}
            onSort={() => sortBy(groupColumn)}
          >
            {scope.kind === "company" ? "Campaign" : "Opportunity"}
          </TableHead>
          <TableHead
            className="w-[16%]"
            sort={columnSort("postedAt")}
            onSort={() => sortBy("postedAt")}
          >
            Date posted
          </TableHead>
          <TableHead className="w-[10%]" sort={columnSort("views")} onSort={() => sortBy("views")}>
            Views
          </TableHead>
          <TableHead className="w-[10%]" sort={columnSort("spent")} onSort={() => sortBy("spent")}>
            Spent
          </TableHead>
        </TableHeader>
        <TableBody>
          {!loading &&
            posts.map((post) => (
              <TableRow
                key={post.id}
                aria-label={`${post.title} by ${post.creator.name}`}
                className="cursor-pointer hover:bg-gray-25"
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("button")) return;
                  openDetails(post, event.currentTarget.querySelector<HTMLButtonElement>("button"));
                }}
              >
                <TableCell
                  avatar={
                    <VideoThumbnail
                      mediaId={post.mediaId}
                      className="aspect-video w-12 shrink-0 rounded"
                    />
                  }
                >
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    title={post.title}
                    className={cn(
                      "max-w-full cursor-pointer truncate rounded-xs text-left font-medium",
                      focusRing,
                    )}
                    onClick={(event) => openDetails(post, event.currentTarget)}
                  >
                    {post.title}
                  </button>
                </TableCell>
                <TableCell
                  avatar={
                    <span aria-hidden>
                      <CreatorAvatar
                        name={post.creator.name}
                        mediaId={post.creator.profilePictureMediaId}
                        className="[&>*]:bg-gray-50 [&>*]:text-gray-700"
                      />
                    </span>
                  }
                  title={post.creator.name}
                >
                  {post.creator.name}
                </TableCell>
                <TableCell title={groupTitle(post)}>{groupTitle(post)}</TableCell>
                <TableCell>
                  {post.postedAt === null ? (
                    "—"
                  ) : (
                    <time dateTime={new Date(post.postedAt).toISOString()}>
                      {dateFormatter.format(post.postedAt)}
                    </time>
                  )}
                </TableCell>
                <TableCell title={post.metrics.views?.toLocaleString("en-US")}>
                  {formatMetric(post.metrics.views)}
                </TableCell>
                <TableCell>{formatAmount(post.spentAmount, data.currency)}</TableCell>
              </TableRow>
            ))}
        </TableBody>
      </TableCard>

      {loading && <AnalyticsLoading label="Loading posts" compact />}
      {result?.isPartial && <AnalyticsPartial />}
      {!searchError && !loading && posts.length === 0 && (
        <div role="status" className="flex flex-col items-center gap-1 py-8 text-center">
          <h3 className="text-body-lg font-medium text-gray-950">No matching posts</h3>
          <p className="text-body-sm text-gray-500">
            Try another search or clear your creator filter.
          </p>
          <Button variant="primary-ghost" onClick={resetFilters} className="mt-2">
            Reset filters
          </Button>
        </div>
      )}
      {!searchError && (position.index > 0 || (result && !result.isDone)) && (
        <nav aria-label={`${tableTitle} pages`} className="flex items-center justify-center gap-3">
          <Button
            variant="secondary-subtle"
            size="sm"
            disabled={position.index === 0 || loading}
            onClick={() =>
              setPagination({
                ...position,
                index: Math.max(0, position.index - 1),
              })
            }
          >
            Previous
          </Button>
          <span className="text-body-sm text-gray-500">Page {position.index + 1}</span>
          <Button
            variant="secondary-subtle"
            size="sm"
            disabled={!result || result.isDone || loading}
            onClick={() => {
              if (result)
                setPagination({
                  key: resetKey,
                  cursors: [
                    ...position.cursors.slice(0, position.index + 1),
                    result.continueCursor,
                  ],
                  index: position.index + 1,
                });
            }}
          >
            Next
          </Button>
        </nav>
      )}
      {selectedPost && selectedCampaignId && detailsOpen && (
        <ErrorBoundary
          key={`${selectedPost.id}:${detailAttempt}`}
          fallback={() => (
            <Modal
              open={detailsOpen}
              onOpenChange={setDetailsOpen}
              title="Post details unavailable"
              finalFocus={lastTrigger}
            >
              <div className="space-y-4" role="alert">
                <p>We couldn’t load this post. It may have changed or no longer be available.</p>
                <Button onClick={() => setDetailAttempt((value) => value + 1)}>Try again</Button>
              </div>
            </Modal>
          )}
        >
          <AnalyticsPostDetail
            campaignId={selectedCampaignId}
            postId={selectedPost.id}
            title={selectedPost.title}
            currency={data.currency}
            historyReferenceTime={
              posts.find((post) => post.id === selectedPost.id)?.updatedAt ??
              selectedPost.updatedAt ??
              now
            }
            referenceTime={now}
            open={detailsOpen}
            onOpenChange={setDetailsOpen}
            finalFocus={lastTrigger}
          />
        </ErrorBoundary>
      )}
    </div>
  );
}
