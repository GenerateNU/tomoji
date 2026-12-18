"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMemo, useState } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { CreatorAvatar } from "@/components/creator-avatar";
import { Tag } from "@/components/ui/badge";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useStablePaginatedQuery } from "@/hooks/use-stable-paginated-query";
import { useStableQuery } from "@/hooks/use-stable-query";
import {
  companyApplicationStatusTag,
  tabCountLabel,
  type CompanyApplicationTab,
} from "../lib/company-application-status";
import { formatAppliedDate } from "../lib/format";
import { ApplicantPrefetch } from "../hooks/use-applicant-details";
import { CompanyApplicationModal } from "./company-application-modal";

const PAGE_SIZE = 25;
const CELL = "px-3 last:pr-3";

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
  profilePictureMediaId?: Id<"mediaUploads">;
  opportunityId: Id<"opportunities">;
  opportunityTitle: string;
  campaignTitle: string;
  status: Doc<"applications">["status"];
  appliedAt: number;
};

type SortKey = "creatorName" | "opportunityTitle" | "status" | "appliedAt";
type Sort = { key: SortKey; direction: "ascending" | "descending" };

/**
 * Only the date sorts across the whole list, because that is the order the
 * query paginates in. Name and status reorder the rows already loaded, the
 * same as the opportunity modal's table; with more than a page loaded they
 * sort what is on screen rather than everything.
 */
function sortRows(rows: Row[], sort: Sort): Row[] {
  const sorted = [...rows].sort((a, b) => {
    if (sort.key === "appliedAt") return a.appliedAt - b.appliedAt;
    if (sort.key === "status") return a.status.localeCompare(b.status);
    if (sort.key === "opportunityTitle")
      return a.opportunityTitle.localeCompare(b.opportunityTitle);
    return a.creatorName.localeCompare(b.creatorName);
  });
  return sort.direction === "ascending" ? sorted : sorted.reverse();
}

export function CompanyApplications({
  initialTab = "applications",
}: {
  initialTab?: CompanyApplicationTab;
}) {
  const [tab, setTab] = useState<CompanyApplicationTab>(initialTab);
  const [sort, setSort] = useState<Sort>({
    key: "appliedAt",
    direction: "descending",
  });
  const [open, setOpen] = useState<Row | null>(null);
  // The row under the pointer or focus. Its details load before the click, so
  // the modal usually opens with the whole profile already in the cache.
  const [warm, setWarm] = useState<Row | null>(null);

  const { data: counts } = useStableQuery(api.applications.tabCountsForCompany, {});
  const {
    results,
    status: pageStatus,
    loadMore,
  } = useStablePaginatedQuery(
    api.applications.listForCompany,
    { tab },
    { initialNumItems: PAGE_SIZE },
  );

  const rows = useMemo(() => sortRows(results as Row[], sort), [results, sort]);
  // With nothing in any tab there is nothing to switch between.
  const none =
    counts !== undefined &&
    counts.applications.count + counts.offers.count + counts.archived.count === 0;

  function toggleSort(key: SortKey) {
    setSort((current) =>
      current.key === key
        ? {
            key,
            direction: current.direction === "ascending" ? "descending" : "ascending",
          }
        : { key, direction: key === "appliedAt" ? "descending" : "ascending" },
    );
  }

  /** "unsorted" keeps the arrows visible on the columns not driving the order. */
  function sortState(key: SortKey): "unsorted" | Sort["direction"] {
    return sort.key === key ? sort.direction : "unsorted";
  }

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-lg font-medium text-gray-950">Applications</h1>
      </header>

      {none ? (
        <div className="flex flex-col items-center gap-2 py-24 text-center">
          <p className="text-body-lg font-medium text-gray-950">No applications yet</p>
          <p className="max-w-sm text-body text-gray-500">
            When creators apply to one of your opportunities, their applications show up here.
          </p>
        </div>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(next) => setTab(next as CompanyApplicationTab)}
          className="gap-6"
        >
          <TabsList>
            <TabsTrigger value="applications">
              Applications
              {counts && <TabsCount>{tabCountLabel(counts.applications)}</TabsCount>}
            </TabsTrigger>
            <TabsTrigger value="offers">
              Offers
              {counts && <TabsCount>{tabCountLabel(counts.offers)}</TabsCount>}
            </TabsTrigger>
            <TabsTrigger value="archived">
              Archived
              {counts && <TabsCount>{tabCountLabel(counts.archived)}</TabsCount>}
            </TabsTrigger>
          </TabsList>

          <TabsContent value={tab} className="flex flex-col gap-6">
            {/* The tab above already names it, so the title is for screen readers.
                Rows hover past the text, so the table reaches 12px into the page
                margin and the cells pad it back in line with the tabs. */}
            <TableCard
              bare
              hideTitle
              title="Applications"
              className="-mx-3 [&_table]:border-separate [&_table]:border-spacing-0"
            >
              {/* TableHeader renders the row itself; a TableRow here would nest
                  one <tr> in another and break the column widths. */}
              <TableHeader>
                <TableHead
                  sort={sortState("creatorName")}
                  onSort={() => toggleSort("creatorName")}
                  className={`w-[26%] ${CELL}`}
                >
                  Creator
                </TableHead>
                <TableHead
                  sort={sortState("opportunityTitle")}
                  onSort={() => toggleSort("opportunityTitle")}
                  className={`w-[46%] ${CELL} max-sm:hidden`}
                >
                  Opportunity
                </TableHead>
                <TableHead
                  sort={sortState("status")}
                  onSort={() => toggleSort("status")}
                  className={CELL}
                >
                  Status
                </TableHead>
                <TableHead
                  sort={sortState("appliedAt")}
                  onSort={() => toggleSort("appliedAt")}
                  className={`${CELL} max-sm:hidden`}
                >
                  Date
                </TableHead>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const tag = companyApplicationStatusTag(row.status);
                  return (
                    <TableRow
                      key={row.applicationId}
                      onClick={() => setOpen(row)}
                      onPointerEnter={() => setWarm(row)}
                      onFocus={() => setWarm(row)}
                      className="cursor-pointer hover:[&>td]:bg-gray-25 [&>td:first-child]:rounded-l [&>td:last-child]:rounded-r max-sm:[&>td:nth-child(3)]:rounded-r"
                    >
                      <TableCell type="custom" className={`text-body ${CELL}`}>
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="shrink-0 max-sm:hidden">
                            <CreatorAvatar
                              tone="neutral"
                              name={row.creatorName}
                              mediaId={row.profilePictureMediaId}
                            />
                          </span>
                          <div className="flex min-w-0 flex-col gap-0.5">
                            <span className="truncate font-medium">{row.creatorName}</span>
                            {/* The Opportunity column is hidden on small screens. */}
                            <span className="truncate text-body-sm text-gray-500 sm:hidden">
                              {row.opportunityTitle}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell type="custom" className={`text-body ${CELL} max-sm:hidden`}>
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span className="truncate">{row.opportunityTitle}</span>
                          <span className="truncate text-body-sm text-gray-500">
                            {row.campaignTitle}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell type="custom" className={CELL}>
                        <Tag size="md" tone={tag.tone}>
                          {tag.label}
                        </Tag>
                      </TableCell>
                      <TableCell className={`text-body ${CELL} max-sm:hidden`}>
                        <time dateTime={new Date(row.appliedAt).toISOString()}>
                          {formatAppliedDate(row.appliedAt)}
                        </time>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </TableCard>

            {rows.length === 0 && pageStatus !== "LoadingFirstPage" && (
              <p className="py-8 text-center text-body text-gray-500">Nothing here yet.</p>
            )}

            {pageStatus === "CanLoadMore" && (
              <div className="flex justify-center">
                <Button variant="secondary-subtle" onClick={() => loadMore(PAGE_SIZE)}>
                  Load more
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
      )}

      {/* Prefetching is speculative: a profile that can't load (say the creator
          deactivated) must not take the page down just because the row was
          hovered. Keyed so the next row gets a fresh boundary. */}
      {warm && (
        <ErrorBoundary key={warm.applicationId} fallback={() => null}>
          <ApplicantPrefetch applicant={warm} />
        </ErrorBoundary>
      )}
      <CompanyApplicationModal
        row={open}
        onOpenChange={(next: boolean) => {
          if (!next) setOpen(null);
        }}
      />
    </div>
  );
}
