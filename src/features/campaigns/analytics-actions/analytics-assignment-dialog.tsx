"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useState } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AssignmentExamples } from "@/features/assignments/components/assignment-examples";

type Props = {
  assignmentId: Id<"assignments">;
  deliverableId?: Id<"deliverables">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** Company-readable brief and agreed terms, without the creator-only submission flow. */
export function AnalyticsAssignmentDialog({ open, onOpenChange, ...target }: Props) {
  const [attempt, setAttempt] = useState(0);
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Assignment details"
      titleSize="lg"
      className="max-w-[742px]"
    >
      {open && (
        <ErrorBoundary
          key={`${target.assignmentId}:${attempt}`}
          fallback={() => (
            <div role="alert" className="space-y-3">
              <p>We couldn’t load this assignment.</p>
              <Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>
            </div>
          )}
        >
          <AssignmentDetails {...target} />
        </ErrorBoundary>
      )}
    </Modal>
  );
}

function AssignmentDetails({ assignmentId, deliverableId }: Omit<Props, "open" | "onOpenChange">) {
  const assignment = useQuery(api.assignments.get, { assignmentId });
  const opportunity = useQuery(
    api.opportunities.get,
    assignment ? { opportunityId: assignment.opportunityId } : "skip",
  );
  const deliverables = useQuery(
    api.deliverables.list,
    assignment ? { opportunityId: assignment.opportunityId } : "skip",
  );
  if (!assignment || !opportunity || !deliverables)
    return <Skeleton className="h-60 w-full" role="status" aria-label="Loading assignment" />;
  const selected = deliverableId
    ? deliverables.filter((item) => item._id === deliverableId)
    : deliverables;
  const money = (amount: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount / 100);
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-body-lg font-medium">{opportunity.title}</h3>
        <p className="mt-2 text-body-sm text-gray-500">
          Assigned{" "}
          {new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" }).format(
            assignment._creationTime,
          )}
        </p>
      </div>
      <dl className="grid gap-4 rounded-lg bg-gray-50 p-4 sm:grid-cols-3">
        {[
          ["Base payment", money(assignment.fixedFeeCents)],
          ["CPM", money(assignment.cpmRateCents)],
          ["Payment cap", money(assignment.paymentCapCents)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-body-sm text-gray-500">{label}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="space-y-2">
        <h3 className="font-medium">Content requirements</h3>
        <p className="whitespace-pre-wrap wrap-anywhere">
          {opportunity.contentRequirements || opportunity.description}
        </p>
      </section>
      {selected.map((item) => (
        <section key={item._id} className="space-y-2">
          <h3 className="font-medium">{item.title}</h3>
          <p className="whitespace-pre-wrap wrap-anywhere">{item.description}</p>
          {"exampleMediaIds" in item && !!item.exampleMediaIds?.length && (
            <AssignmentExamples deliverableId={item._id} mediaIds={item.exampleMediaIds} />
          )}
        </section>
      ))}
    </div>
  );
}
