import type { Doc } from "@convex/_generated/dataModel";

export type ApplicationStatus = Doc<"applications">["status"];

/** What a creator sees for each status. */
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending: "Submitted",
  offered: "Offer received",
  accepted: "Accepted",
  declined: "Declined",
  rejected: "Rejected",
  offerExpired: "Offer expired",
  opportunityFull: "Opportunity full",
  opportunityClosed: "Opportunity closed",
};

/**
 * The Applications tab that lists an application in each status. Mirrors the
 * server's `APPLICATION_TAB_STATUSES`; a test keeps the two in step.
 */
const TAB_BY_STATUS = {
  pending: "applications",
  rejected: "applications",
  opportunityFull: "applications",
  opportunityClosed: "applications",
  offered: "offers",
  offerExpired: "offers",
  declined: "offers",
  accepted: "accepted",
} as const satisfies Record<ApplicationStatus, string>;

export function applicationTab(status: ApplicationStatus) {
  return TAB_BY_STATUS[status];
}

/**
 * The tag that says why an application went nowhere, for the application
 * pop-up's header; null when there's nothing to add. A full opportunity reads
 * as a rejection, as `ApplicationStatusBadge` shows it in the table. Pending
 * applications already read as "Applied", and offers get the offer's own tag.
 */
export function applicationOutcomeTag(
  status: ApplicationStatus,
): { label: string; tone: "destructive" | "neutral" } | null {
  switch (status) {
    case "rejected":
    case "opportunityFull":
      return { label: APPLICATION_STATUS_LABELS.rejected, tone: "destructive" };
    case "opportunityClosed":
      return { label: APPLICATION_STATUS_LABELS.opportunityClosed, tone: "neutral" };
    default:
      return null;
  }
}
