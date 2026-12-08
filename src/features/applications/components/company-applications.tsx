"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, getInitials } from "@/components/ui/avatar";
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
  formatAppliedDate,
  tabCountLabel,
  type CompanyApplicationTab,
} from "../lib/company-application-status";
import { CompanyApplicationModal } from "./company-application-modal";

const PAGE_SIZE = 25;

type Row = {
  applicationId: Id<"applications">;
  creatorId: Id<"creators">;
  creatorName: string;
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
  const [sort, setSort] = useState<Sort>({ key: "appliedAt", direction: "descending" });
  const [open, setOpen] = useState<Row | null>(null);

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
        ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
        : { key, direction: key === "appliedAt" ? "descending" : "ascending" },
    );
  }

  /** "unsorted" keeps the arrows visible on the columns not driving the order. */
  function sortState(key: SortKey): "unsorted" | Sort["direction"] {
    return sort.key === key ? sort.direction : "unsorted";
  }

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-heading-lg font-medium text-gray-950">Applications</h1>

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
            {/* The tab above already names it, so the title is for screen readers. */}
            <TableCard bare hideTitle title="Applications">
              {/* TableHeader renders the row itself; a TableRow here would nest
                one <tr> in another and break the column widths. */}
              <TableHeader>
                <TableHead sort={sortState("creatorName")} onSort={() => toggleSort("creatorName")}>
                  Creator
                </TableHead>
                <TableHead sort={sortState("status")} onSort={() => toggleSort("status")}>
                  Status
                </TableHead>
                <TableHead sort={sortState("appliedAt")} onSort={() => toggleSort("appliedAt")}>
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
                      className="cursor-pointer"
                    >
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar size={32} initials={getInitials(row.creatorName)} />
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate font-medium text-gray-950">
                              {row.creatorName}
                            </span>
                            <span className="truncate text-body-xs text-gray-500">
                              {row.campaignTitle}
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Tag tone={tag.tone}>{tag.label}</Tag>
                      </TableCell>
                      <TableCell className="text-gray-500">
                        {formatAppliedDate(row.appliedAt)}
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

      <CompanyApplicationModal
        row={open}
        onOpenChange={(next: boolean) => {
          if (!next) setOpen(null);
        }}
      />
    </div>
  );
}
