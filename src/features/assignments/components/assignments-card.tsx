"use client";

import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { AssignmentRow } from "@/components/assignment-row";
import { Panel, PanelLoading } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { QUEUE_LABELS, type Queue } from "../lib/assignment-queues";

// The design lists a handful; the Assignments page has the rest.
const SHOWN = 5;

// Assignments don't have due dates yet, so the row's tag says which stage it's
// in, with the workspace tab's wording, instead of the design's "Due in N days".
const ROW_STATUS = {
  notStarted: "todo",
  changesNeeded: "changesNeeded",
  review: "submitted",
  approved: "submitted",
} as const satisfies Record<Queue, "todo" | "submitted" | "changesNeeded">;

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
      // A first page can come back short with more to come, so count what's shown.
      count={loading || shown.length === 0 ? undefined : `${shown.length}${hasMore ? "+" : ""}`}
      countLabel="current"
      description="Assignment list"
    >
      {loading ? (
        <PanelLoading label="Loading assignments…" itemClassName="h-11 rounded" />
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
