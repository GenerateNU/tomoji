"use client";

import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { AssignmentRow } from "@/components/assignment-row";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { QUEUE_LABELS, type Queue } from "../lib/assignment-queues";

// The design lists a handful; the Assignments page has the rest.
const SHOWN = 5;

// Assignments don't have due dates yet, so the row's tag says which stage it's
// in, with the workspace tab's wording, instead of the design's "Due in N days".
const ROW_STATUS = {
  notStarted: "todo",
  changesNeeded: "todo",
  review: "submitted",
  approved: "submitted",
} as const satisfies Record<Queue, "todo" | "submitted">;

/** Home's list of the creator's current assignments, newest first. */
export function AssignmentsCard() {
  // One extra row says whether there are more than the card shows.
  const { results, status } = usePaginatedQuery(
    api.assignments.listMineSummaries,
    { phase: "current", order: "desc" },
    { initialNumItems: SHOWN + 1 },
  );
  const loading = status === "LoadingFirstPage";
  const shown = results.slice(0, SHOWN);
  const hasMore = results.length > SHOWN || status !== "Exhausted";

  return (
    <Panel
      title="Assignments"
      count={
        loading || shown.length === 0 ? undefined : (
          <>
            {hasMore ? `${SHOWN}+` : shown.length}
            <span className="sr-only"> current</span>
          </>
        )
      }
      description="Assignment list"
    >
      {loading ? (
        <div aria-busy className="flex flex-col gap-2">
          <span role="status" className="sr-only">
            Loading assignments…
          </span>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-11 rounded" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="py-4 text-body-sm text-gray-500">
          No current assignments. Claim a spot on an opportunity to start one.
        </p>
      ) : (
        <ul aria-label="Current assignments" className="flex flex-col">
          {shown.map((row) => (
            <li key={row._id}>
              <AssignmentRow
                status={ROW_STATUS[row.queue]}
                title={row.title ?? row.opportunityTitle ?? "Assignment"}
                due={QUEUE_LABELS[row.queue]}
                render={<Link href={`/assignments/${row._id}?status=${row.queue}`} />}
              />
            </li>
          ))}
        </ul>
      )}
      <Link
        href="/assignments"
        className={buttonVariants({ variant: "primary-subtle", className: "self-start" })}
      >
        View all assignments
      </Link>
    </Panel>
  );
}
