"use client";

import { useRef, useState } from "react";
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
import { formatCount, formatMoney } from "./data";
import type { AnalyticsPost, CampaignAnalyticsData } from "./types";

type SortColumn = "assignment" | "creator" | "opportunity" | "date" | "views" | "spent";
type SortDirection = "ascending" | "descending";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function totalSpent(post: AnalyticsPost) {
  return post.baseAmount + post.cpmAmount;
}

function comparePosts(a: AnalyticsPost, b: AnalyticsPost, column: SortColumn) {
  switch (column) {
    case "assignment":
      return a.title.localeCompare(b.title);
    case "creator":
      return a.creator.name.localeCompare(b.creator.name);
    case "opportunity":
      return a.opportunity.title.localeCompare(b.opportunity.title);
    case "date":
      return a.postedAt - b.postedAt;
    case "views":
      return a.metrics.views - b.metrics.views;
    case "spent":
      return totalSpent(a) - totalSpent(b);
  }
}

/** Search and sorting operate on the same explicitly labelled preview dataset. */
export function PostsTab({ data }: { data: CampaignAnalyticsData }) {
  const [search, setSearch] = useState("");
  const [creatorId, setCreatorId] = useState("all");
  const [sort, setSort] = useState<{ column: SortColumn; direction: SortDirection }>({
    column: "date",
    direction: "descending",
  });
  const [selectedPost, setSelectedPost] = useState<AnalyticsPost | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const lastTrigger = useRef<HTMLButtonElement>(null);
  const query = search.trim().toLocaleLowerCase("en-US");
  const creators = [...new Map(data.posts.map((post) => [post.creator.id, post.creator])).values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((creator) => ({ value: creator.id, label: creator.name }));
  const posts = data.posts
    .filter(
      (post) =>
        (creatorId === "all" || post.creator.id === creatorId) &&
        (!query || `${post.title} ${post.creator.name}`.toLocaleLowerCase("en-US").includes(query)),
    )
    .sort((a, b) => {
      const comparison = comparePosts(a, b, sort.column);
      return (
        (sort.direction === "ascending" ? comparison : -comparison) || a.id.localeCompare(b.id)
      );
    });

  function sortBy(column: SortColumn) {
    setSort((current) => ({
      column,
      direction:
        current.column === column && current.direction === "ascending" ? "descending" : "ascending",
    }));
  }

  function openDetails(post: AnalyticsPost, trigger: HTMLButtonElement | null) {
    lastTrigger.current = trigger;
    setSelectedPost(post);
    setDetailsOpen(true);
  }

  function resetFilters() {
    setSearch("");
    setCreatorId("all");
  }

  function columnSort(column: SortColumn) {
    return sort.column === column ? sort.direction : "unsorted";
  }

  if (data.posts.length === 0) {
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
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center">
        <TextField
          aria-label="Search creators or posts"
          type="search"
          placeholder="Search creators or posts"
          icon={RiSearchLine}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="min-w-0 sm:w-100"
        />
        <SelectField
          label="Creator"
          options={[{ value: "all", label: "All creators" }, ...creators]}
          value={creatorId}
          onValueChange={(value) => setCreatorId(value ?? "all")}
          className="min-w-0 sm:w-50 sm:shrink-0 [&>label]:sr-only"
        />
      </div>

      <TableCard
        bare
        hideTitle
        title="Campaign posts"
        count={posts.length}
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
          <TableHead className="w-[16%]" sort={columnSort("date")} onSort={() => sortBy("date")}>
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
          {posts.map((post) => (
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
                <time dateTime={new Date(post.postedAt).toISOString()}>
                  {dateFormatter.format(post.postedAt)}
                </time>
              </TableCell>
              <TableCell title={post.metrics.views.toLocaleString("en-US")}>
                {formatCount(post.metrics.views)}
              </TableCell>
              <TableCell>{formatMoney(totalSpent(post), data.currency)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>

      {posts.length === 0 && (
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
      {selectedPost && (
        <AnalyticsPostDetail
          key={selectedPost.id}
          post={selectedPost}
          currency={data.currency}
          referenceTime={data.updatedAt}
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          finalFocus={lastTrigger}
        />
      )}
    </div>
  );
}
