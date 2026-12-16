"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMemo, useState } from "react";
import { RiSearchLine } from "@remixicon/react";
import { ErrorBoundary } from "@/components/error-boundary";
import { TextField } from "@/components/text-field";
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
import { useDebouncedValue } from "@/hooks/use-debounced-value";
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

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
  profilePictureMediaId?: Id<"mediaUploads">;
  campaignTitle: string;
  status: Doc<"applications">["status"];
  appliedAt: number;
};

type SortKey = "creatorName" | "status" | "appliedAt";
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
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>({
    key: "appliedAt",
    direction: "descending",
  });
  const [open, setOpen] = useState<Row | null>(null);
  // The row under the pointer or focus. Its details load before the click, so
  // the modal usually opens with the whole profile already in the cache.
  const [warm, setWarm] = useState<Row | null>(null);

  const debouncedSearch = useDebouncedValue(search, 300);
  const { data: counts } = useStableQuery(api.applications.tabCountsForCompany, {});
  const {
    results,
    status: pageStatus,
    loadMore,
  } = useStablePaginatedQuery(
    api.applications.listForCompany,
    {
      tab,
      ...(debouncedSearch.trim() === "" ? {} : { search: debouncedSearch }),
    },
    { initialNumItems: PAGE_SIZE },
  );

  const rows = useMemo(() => sortRows(results as Row[], sort), [results, sort]);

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

      <TextField
        label="Search"
        placeholder="Search by applicant"
        value={search}
        icon={RiSearchLine}
        className="w-full max-w-xs"
        onChange={(event) => setSearch(event.target.value)}
      />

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
          {/* The tab above already names it, so the title is for screen readers. */}
          <TableCard bare hideTitle title="Applications">
            {/* TableHeader renders the row itself; a TableRow here would nest
                one <tr> in another and break the column widths. */}
            <TableHeader>
              <TableHead sort={sortState("creatorName")} onSort={() => toggleSort("creatorName")}>
                Creator
              </TableHead>
              <TableHead
                sort={sortState("status")}
                onSort={() => toggleSort("status")}
                className="w-36 sm:w-64"
              >
                Status
              </TableHead>
              <TableHead
                sort={sortState("appliedAt")}
                onSort={() => toggleSort("appliedAt")}
                className="w-40 max-sm:hidden"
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
                    className="cursor-pointer"
                  >
                    <TableCell type="custom" className="text-body">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="shrink-0 max-sm:hidden">
                          <CreatorAvatar
                            name={row.creatorName}
                            mediaId={row.profilePictureMediaId}
                          />
                        </span>
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">{row.creatorName}</span>
                          <span className="truncate text-body-sm text-gray-500">
                            {row.campaignTitle}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell type="custom">
                      <Tag size="md" tone={tag.tone}>
                        {tag.label}
                      </Tag>
                    </TableCell>
                    <TableCell className="text-body max-sm:hidden">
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
            <p className="py-8 text-center text-body text-gray-500">
              {debouncedSearch.trim() === ""
                ? "Nothing here yet."
                : `No applicants matching “${debouncedSearch.trim()}”.`}
            </p>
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
