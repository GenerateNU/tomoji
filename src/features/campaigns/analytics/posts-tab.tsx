"use client";

import { useRef, useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { AnalyticsLoading, AnalyticsPartial } from "./analytics-shared";
import { RiSearchLine } from "@remixicon/react";
import { SelectField } from "@/components/select-field";
import { TextField } from "@/components/text-field";
import { Avatar, getInitials } from "@/components/ui/avatar";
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

type SortColumn = "assignment" | "creator" | "opportunity" | "postedAt" | "views" | "spent";
type SortDirection = "ascending" | "descending";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** Each page is scoped, filtered and sorted by the backend; campaign totals come from overview. */
export function PostsTab({
  campaignId,
  overview: data,
  now,
}: {
  campaignId: Id<"campaigns">;
  overview: AnalyticsOverview;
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
  const [selectedPost, setSelectedPost] = useState<AnalyticsPostRow | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const lastTrigger = useRef<HTMLButtonElement>(null);
  const creators = data.creators.map((creator) => ({
    value: creator.id,
    label: creator.name,
  }));
  const queryArgs = {
    campaignId,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(creatorId !== "all" ? { creatorId: creatorId as Id<"creators"> } : {}),
    sort: sort.column,
    direction: sort.direction === "ascending" ? ("asc" as const) : ("desc" as const),
  };
  const resetKey = JSON.stringify(queryArgs);
  const [pagination, setPagination] = useState<{
    key: string;
    cursors: (string | null)[];
    index: number;
  }>({ key: "", cursors: [null], index: 0 });
  const position =
    pagination.key === resetKey ? pagination : { key: resetKey, cursors: [null], index: 0 };
  // Retain page metadata (matched count / partial results) alongside opaque cursor pagination.
  const result = useQuery(
    api.campaignAnalytics.listPosts,
    searchError || debouncedSearch.length > 200
      ? "skip"
      : {
          ...queryArgs,
          paginationOpts: { numItems: 20, cursor: position.cursors[position.index] },
        },
  );
  const posts = result?.page ?? [];
  const searching = normalizedSearch !== debouncedSearch;
  const loading = !searchError && (result === undefined || searching);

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

  function openDetails(post: AnalyticsPostRow, trigger: HTMLButtonElement | null) {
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
        title="Campaign posts"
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
            sort={columnSort("opportunity")}
            onSort={() => sortBy("opportunity")}
          >
            Opportunity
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
                <TableCell>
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
                      <Avatar
                        size={32}
                        initials={getInitials(post.creator.name)}
                        className="[&>*]:bg-gray-50 [&>*]:text-gray-700"
                      />
                    </span>
                  }
                  title={post.creator.name}
                >
                  {post.creator.name}
                </TableCell>
                <TableCell title={post.opportunity.title}>{post.opportunity.title}</TableCell>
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
        <nav aria-label="Campaign posts pages" className="flex items-center justify-center gap-3">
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
      {selectedPost && detailsOpen && (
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
            campaignId={campaignId}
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
