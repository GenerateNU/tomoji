"use client";

import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Id } from "@convex/_generated/dataModel";
import { RiPlayLine } from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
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
import { labels } from "@/features/submissions/lib/queue";
import { CreatorIdentityCell } from "./creator-cell";
import { formatCompactAgo, formatModalDate } from "./lib/format";
import { ROWS_CLASS, TableSkeleton, TabMessage } from "./paginated-table";

type Row = FunctionReturnType<typeof api.submissions.listOpportunityQueue>["rows"][number];
type SortKey = "title" | "creator" | "submitted" | "status";
type Sort = { key: SortKey; direction: "ascending" | "descending" };

const COMPARE: Record<SortKey, (a: Row, b: Row) => number> = {
  title: (a, b) => a.title.localeCompare(b.title),
  creator: (a, b) => a.creatorName.localeCompare(b.creatorName),
  submitted: (a, b) => a.submittedAt - b.submittedAt,
  status: (a, b) => labels[a.status].localeCompare(labels[b.status]),
};

/** The latest draft per creator and assignment on this opportunity. */
export function SubmissionsTab({
  opportunityId,
  now,
}: {
  opportunityId: Id<"opportunities">;
  now: number;
}) {
  const queue = useQuery(api.submissions.listOpportunityQueue, {
    opportunityId,
  });
  const [sort, setSort] = useState<Sort>({
    key: "submitted",
    direction: "descending",
  });
  const sorted = useMemo(() => {
    const rows = [...(queue?.rows ?? [])].sort(COMPARE[sort.key]);
    return sort.direction === "ascending" ? rows : rows.reverse();
  }, [queue, sort]);

  if (queue === undefined) return <TableSkeleton label="Loading submissions" />;
  if (queue.rows.length === 0) {
    // Empty and capped are different answers, so never call a truncated read empty.
    return queue.isCapped ? (
      <TabMessage title="Too many submissions to list">
        This opportunity has more drafts than this tab can show. Review them from the Submissions
        page.
      </TabMessage>
    ) : (
      <TabMessage icon={RiPlayLine} title="No submissions yet" />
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
    <div className="flex flex-col gap-3">
      <TableCard
        title="Submissions"
        count={queue.rows.length}
        hideTitle
        bare
        className={ROWS_CLASS}
      >
        <TableHeader>
          <TableHead sort={sortOf("title")} onSort={sortBy("title")} className="sm:w-[33%]">
            Assignment
          </TableHead>
          <TableHead sort={sortOf("creator")} onSort={sortBy("creator")}>
            Creator
          </TableHead>
          <TableHead
            sort={sortOf("submitted")}
            onSort={sortBy("submitted")}
            className="w-[20%] max-sm:hidden"
          >
            Submitted
          </TableHead>
          <TableHead sort={sortOf("status")} onSort={sortBy("status")} className="w-32 sm:w-[18%]">
            Status
          </TableHead>
        </TableHeader>
        <TableBody>
          {sorted.map((row) => (
            <TableRow key={row.submissionId}>
              <TableCell type="custom">
                <Link href="/submissions" className="truncate hover:underline">
                  {row.title}
                </Link>
              </TableCell>
              <TableCell type="custom">
                <CreatorIdentityCell
                  creator={{
                    name: row.creatorName,
                    handle: row.creatorHandle,
                    pictureId: row.creatorPictureId,
                  }}
                />
              </TableCell>
              <TableCell type="custom" className="max-sm:hidden">
                <time dateTime={new Date(row.submittedAt).toISOString()} className="flex flex-col">
                  <span className="text-gray-950">{formatCompactAgo(row.submittedAt, now)}</span>
                  <span className="text-body-sm text-gray-500">
                    {formatModalDate(row.submittedAt)}
                  </span>
                </time>
              </TableCell>
              <TableCell type="custom">
                <Tag tone="neutral" size="md">
                  {labels[row.status]}
                </Tag>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </TableCard>
      {queue.isCapped && (
        <p className="text-body-sm text-gray-500">Showing your most recent submissions.</p>
      )}
    </div>
  );
}
