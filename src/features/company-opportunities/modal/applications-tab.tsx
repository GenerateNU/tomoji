"use client";

import type { api } from "@convex/_generated/api";
import type { PaginationStatus } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";
import { Tag } from "@/components/ui/badge";
import {
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CreatorIdentityCell } from "./creator-cell";
import { formatModalDate } from "./lib/format";
import { applicationStatusTag } from "./lib/status-labels";
import { LoadMore, TableSkeleton, TabMessage } from "./paginated-table";

type Row = FunctionReturnType<typeof api.applications.list>["page"][number];
type SortKey = "creator" | "applied" | "status";
type Sort = { key: SortKey; direction: "ascending" | "descending" };

const statusLabel = (row: Row) => applicationStatusTag(row.status).label;

type ApplicationsTabProps = {
  /** Only gated opportunities take applications; others are claimed directly. */
  isGated: boolean;
  results: Row[];
  status: PaginationStatus;
  loadMore: () => void;
};

/**
 * The Applications tab: who applied to a gated opportunity and where each
 * application stands. Sorting covers the pages loaded so far. Read-only here;
 * offers are made elsewhere.
 */
export function ApplicationsTab({ isGated, results, status, loadMore }: ApplicationsTabProps) {
  const [sort, setSort] = useState<Sort>({ key: "applied", direction: "descending" });
  const sorted = useMemo(() => {
    const compare = {
      creator: (a: Row, b: Row) => {
        // Creators the company can't see sort last whichever way the column runs.
        if (a.creator === null || b.creator === null) {
          return Number(a.creator === null) - Number(b.creator === null);
        }
        const order = a.creator.name.localeCompare(b.creator.name);
        return sort.direction === "ascending" ? order : -order;
      },
      applied: (a: Row, b: Row) => {
        const order = a._creationTime - b._creationTime;
        return sort.direction === "ascending" ? order : -order;
      },
      status: (a: Row, b: Row) => {
        const order = statusLabel(a).localeCompare(statusLabel(b));
        return sort.direction === "ascending" ? order : -order;
      },
    }[sort.key];
    return [...results].sort(compare);
  }, [results, sort]);

  if (!isGated) {
    return (
      <TabMessage title="No applications needed">
        Creators join this opportunity directly, without applying. To review creators first, edit
        the opportunity to require applications.
      </TabMessage>
    );
  }
  if (status === "LoadingFirstPage") return <TableSkeleton label="Loading applications…" />;
  if (results.length === 0) {
    return (
      <TabMessage title="No applications yet">
        Applications appear here as creators apply to this opportunity.
      </TabMessage>
    );
  }

  const sortBy = (key: SortKey) => () =>
    setSort((current) => ({
      key,
      direction:
        current.key === key && current.direction === "ascending" ? "descending" : "ascending",
    }));
  const sortOf = (key: SortKey) => (sort.key === key ? sort.direction : "unsorted");

  return (
    <div className="flex flex-col items-center gap-6">
      <TableCard
        title="Applications"
        count={results.length}
        hideTitle
        bare
        className="self-stretch"
      >
        <TableHeader>
          <TableHead sort={sortOf("creator")} onSort={sortBy("creator")}>
            Creator
          </TableHead>
          <TableHead
            sort={sortOf("applied")}
            onSort={sortBy("applied")}
            className="w-36 max-sm:hidden"
          >
            Date applied
          </TableHead>
          <TableHead sort={sortOf("status")} onSort={sortBy("status")} className="w-30 sm:w-40">
            Status
          </TableHead>
        </TableHeader>
        <TableBody>
          {sorted.map((application) => (
            <TableRow key={application._id}>
              <TableCell type="custom">
                <CreatorIdentityCell creator={application.creator} />
              </TableCell>
              <TableCell className="max-sm:hidden">
                <time dateTime={new Date(application._creationTime).toISOString()}>
                  {formatModalDate(application._creationTime)}
                </time>
              </TableCell>
              <TableCell type="custom">
                <Tag tone="neutral">{statusLabel(application)}</Tag>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>
      <LoadMore status={status} onLoadMore={loadMore} />
    </div>
  );
}
