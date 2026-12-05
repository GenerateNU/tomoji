"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import Link from "next/link";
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
import { formatRelativeTime } from "@/lib/relative-time";
import { TableSkeleton, TabMessage } from "./paginated-table";

const TONES = { pending: "primary", changesRequested: "neutral", approved: "neutral" } as const;

/** The latest draft per creator and assignment, from the company's review queue. */
export function SubmissionsTab({
  deliverableIds,
  now,
}: {
  deliverableIds: Id<"deliverables">[];
  now: number;
}) {
  const queue = useQuery(api.submissions.listCompanyQueue);
  if (queue === undefined) return <TableSkeleton label="Loading submissions" />;
  const ids = new Set<string>(deliverableIds);
  const rows = queue.rows.filter((row) => ids.has(row.deliverableId));
  if (rows.length === 0) {
    return (
      <TabMessage title="No submissions yet">
        Drafts creators submit for this opportunity’s assignments show up here.
      </TabMessage>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <TableCard title="Submissions" count={rows.length} hideTitle className="self-stretch">
        <TableHeader>
          <TableHead>Assignment</TableHead>
          <TableHead className="max-sm:hidden">Creator</TableHead>
          <TableHead className="w-36 max-sm:hidden">Submitted</TableHead>
          <TableHead className="w-40">Status</TableHead>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.submissionId}>
              <TableCell type="custom">
                <Link href="/submissions" className="truncate font-medium hover:underline">
                  {row.title}
                </Link>
              </TableCell>
              <TableCell className="max-sm:hidden">{row.creatorName}</TableCell>
              <TableCell className="max-sm:hidden">
                <time dateTime={new Date(row.submittedAt).toISOString()}>
                  {formatRelativeTime(row.submittedAt, now)}
                </time>
              </TableCell>
              <TableCell type="custom">
                <Tag tone={TONES[row.status]}>{labels[row.status]}</Tag>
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
