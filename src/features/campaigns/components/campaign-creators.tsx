"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiSearchLine } from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useMemo, useRef, useState, type RefObject } from "react";
import { TextField } from "@/components/text-field";
import { CreatorAvatar } from "@/components/creator-avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton, TabMessage } from "@/features/company-opportunities/modal/paginated-table";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { formatMoney } from "@/lib/money";
import {
  filterCreatorRows,
  opportunityOptions,
  resolveOpportunityFilter,
  sortCreatorRows,
  viewCreatorRows,
  type CreatorRow,
  type CreatorSort,
  type CreatorSortKey,
} from "../lib/creator-rows";
import { CreatorProfileModal, type ProfileTarget } from "./creator-profile-modal";
import { CampaignWorkspace } from "./campaign-workspace";
import { CreatorRowActions } from "./creator-row-actions";

/** The Creators section inside the campaign workspace. */
export function CampaignCreatorsPage({ campaignId }: { campaignId: string }) {
  return (
    <CampaignWorkspace campaignId={campaignId} section="creators">
      {(campaign) => <CampaignCreators campaignId={campaign._id} />}
    </CampaignWorkspace>
  );
}

/** The creators on one campaign, one row each, with their live posts and what they have earned. */
export function CampaignCreators({ campaignId }: { campaignId: string }) {
  const result = useQuery(api.assignments.listCampaignCreators, {
    campaignId: campaignId as Id<"campaigns">,
  });
  const [search, setSearch] = useState("");
  const [selectedOpportunity, setSelectedOpportunity] = useState("all");
  const [profile, setProfile] = useState<ProfileTarget | null>(null);
  const finalFocusRef = useRef<HTMLElement | null>(null);
  const [sort, setSort] = useState<CreatorSort>({
    key: "earnings",
    direction: "descending",
  });
  const debouncedSearch = useDebouncedValue(search, 250);

  const rows = result?.rows;
  const opportunities = useMemo(
    () => [{ value: "all", label: "All opportunities" }, ...opportunityOptions(rows ?? [])],
    [rows],
  );
  // The chosen opportunity can disappear from a live roster.
  const opportunityId = resolveOpportunityFilter(selectedOpportunity, opportunities);
  const visible = useMemo(
    () =>
      rows === undefined
        ? []
        : sortCreatorRows(
            viewCreatorRows(filterCreatorRows(rows, debouncedSearch), opportunityId),
            sort,
          ),
    [rows, debouncedSearch, opportunityId, sort],
  );

  function viewProfile(row: CreatorRow, trigger: RefObject<HTMLElement | null>) {
    finalFocusRef.current = trigger.current;
    setProfile({
      creatorId: row.creatorId,
      creatorName: row.creatorName,
      profilePictureMediaId: row.profilePictureMediaId,
      posts: row.posts,
      avgLikes: row.avgLikes,
    });
  }

  // Posts and likes are campaign-wide, so they follow the live row, not the opportunity filter.
  const liveProfile =
    profile === null
      ? null
      : (() => {
          const live = rows?.find((row) => row.creatorId === profile.creatorId);
          return live ? { ...profile, posts: live.posts, avgLikes: live.avgLikes } : profile;
        })();

  function toggleSort(key: CreatorSortKey) {
    setSort((current) =>
      current.key === key
        ? {
            key,
            direction: current.direction === "ascending" ? "descending" : "ascending",
          }
        : {
            key,
            direction: key === "posts" || key === "earnings" ? "descending" : "ascending",
          },
    );
  }

  /** "unsorted" keeps the arrows visible on the columns not driving the order. */
  function sortState(key: CreatorSortKey): "unsorted" | CreatorSort["direction"] {
    return sort.key === key ? sort.direction : "unsorted";
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 py-10 sm:px-10 lg:px-12 lg:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-lg font-medium text-gray-950">Creators</h1>
      </header>

      <div className="flex flex-col gap-3 sm:flex-row">
        <TextField
          type="search"
          aria-label="Search creators"
          placeholder="Search creators"
          className="sm:w-100 [&_svg]:text-gray-400"
          icon={RiSearchLine}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          items={opportunities}
          value={opportunityId}
          onValueChange={(value) => setSelectedOpportunity(value ?? "all")}
        >
          <SelectTrigger aria-label="Filter by opportunity" className="min-w-0 w-full sm:w-49">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {opportunities.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {rows === undefined ? (
        <TableSkeleton label="Loading creators" />
      ) : rows.length === 0 ? (
        <TabMessage title="No creators yet">
          Creators appear here once they accept an offer on one of this campaign’s opportunities.
        </TabMessage>
      ) : visible.length === 0 ? (
        <TabMessage>No creators match these filters.</TabMessage>
      ) : (
        <>
          {result?.isCapped && (
            <p className="text-body-sm text-gray-500">
              Some creators, posts, or earnings may be missing.
            </p>
          )}
          <TableCard bare hideTitle title="Creators" count={visible.length}>
            <TableHeader>
              <TableHead sort={sortState("creatorName")} onSort={() => toggleSort("creatorName")}>
                Creator
              </TableHead>
              <TableHead
                className="max-md:hidden"
                sort={sortState("opportunityTitle")}
                onSort={() => toggleSort("opportunityTitle")}
              >
                Opportunity
              </TableHead>
              <TableHead
                className="w-20 max-md:hidden"
                sort={sortState("posts")}
                onSort={() => toggleSort("posts")}
              >
                Posts
              </TableHead>
              <TableHead
                className="w-28"
                sort={sortState("earnings")}
                onSort={() => toggleSort("earnings")}
              >
                Earnings
              </TableHead>
              <TableHead className="w-10">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableHeader>
            <TableBody>
              {visible.map((view) => (
                <TableRow key={view.row.creatorId}>
                  <TableCell
                    avatar={
                      <CreatorAvatar
                        tone="neutral"
                        name={view.row.creatorName}
                        mediaId={view.row.profilePictureMediaId}
                      />
                    }
                    secondary={
                      <span className="md:hidden">
                        {view.opportunityTitle}
                        {view.moreCount > 0 && ` · +${view.moreCount} more`}
                        {` · ${view.posts} ${view.posts === 1 ? "post" : "posts"}`}
                      </span>
                    }
                  >
                    {view.row.creatorName}
                  </TableCell>
                  <TableCell className="max-md:hidden">
                    <span className="block truncate">{view.opportunityTitle}</span>
                    {view.moreCount > 0 && (
                      <span className="block text-body-xs text-gray-500">
                        +{view.moreCount} more
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="tabular-nums max-md:hidden">{view.posts}</TableCell>
                  <TableCell className="tabular-nums">{formatMoney(view.earnings)}</TableCell>
                  <TableCell>
                    <CreatorRowActions row={view.row} onViewProfile={viewProfile} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </TableCard>
        </>
      )}

      <CreatorProfileModal
        creator={liveProfile}
        onOpenChange={(open) => !open && setProfile(null)}
        finalFocus={finalFocusRef}
      />
    </div>
  );
}
