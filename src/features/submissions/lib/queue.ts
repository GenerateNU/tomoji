import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

export type SubmissionQueueRow = FunctionReturnType<
  typeof api.submissions.listCompanyQueue
>["rows"][number];

export const labels = {
  all: "All",
  pending: "Needs review",
  changesRequested: "Changes requested",
  approved: "Approved",
} as const;

/** "Dec 2, 2026": the day a draft came in, in the viewer's time zone. */
export function formatSubmittedDate(timestamp: number): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(timestamp);
}
