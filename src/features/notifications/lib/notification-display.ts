import {
  RiBankCardLine,
  RiCalendarCloseLine,
  RiCheckLine,
  RiCloseCircleLine,
  RiEditLine,
  RiErrorWarningLine,
  RiRefundLine,
  RiScales3Line,
  RiUserAddLine,
  RiVideoOnLine,
} from "@remixicon/react";
import type { Doc } from "@convex/_generated/dataModel";
import type { notificationTargetKind } from "@convex/schemas/notifications.schema";
import type { IconComponent } from "@/lib/icons";
import { formatRelativeTime } from "@/lib/relative-time";

/** The icon that names each notification's event, per the Activity Item guidance. */
export const NOTIFICATION_ICONS = {
  applicationOffered: RiCheckLine,
  applicationRejected: RiCloseCircleLine,
  applicationOpportunityFull: RiCloseCircleLine,
  applicationOpportunityClosed: RiCloseCircleLine,
  assignmentCancelled: RiCloseCircleLine,
  submissionApproved: RiCheckLine,
  submissionChangesRequested: RiEditLine,
  applicationReceived: RiUserAddLine,
  applicationAccepted: RiCheckLine,
  applicationDeclined: RiCloseCircleLine,
  assignmentClaimed: RiVideoOnLine,
  assignmentTermsAccepted: RiCheckLine,
  assignmentTermsDeclined: RiCloseCircleLine,
  submissionCreated: RiVideoOnLine,
  submissionResubmitted: RiVideoOnLine,
  opportunityClosed: RiCalendarCloseLine,
  campaignClosed: RiCalendarCloseLine,
  applicationOfferExpired: RiCloseCircleLine,
  disputeOpened: RiScales3Line,
  disputeResolved: RiScales3Line,
  disputeOverridden: RiScales3Line,
  payoutPaymentFailed: RiBankCardLine,
  payoutStripeSetupNeeded: RiBankCardLine,
  payoutChargedTwice: RiErrorWarningLine,
  payoutDisputed: RiScales3Line,
  payoutDisputeClosed: RiScales3Line,
  payoutRefunded: RiRefundLine,
} satisfies Record<Doc<"notifications">["type"], IconComponent>;

/** The notification types whose target is `kind`. */
type NotificationTypeFor<Kind extends Doc<"notifications">["target"]["kind"]> = {
  [T in keyof typeof notificationTargetKind]: (typeof notificationTargetKind)[T] extends Kind
    ? T
    : never;
}[keyof typeof notificationTargetKind];
type ApplicationNotificationType = NotificationTypeFor<"application">;
type SubmissionNotificationType = NotificationTypeFor<"submission">;
type AssignmentNotificationType = NotificationTypeFor<"assignment">;

/**
 * Where each application notification leads. A Record, so a new type with an
 * application target is a type error until it picks one instead of falling
 * into a default meant for another role.
 * - offer: the offer itself. The company member also gets
 *   applicationOfferExpired; /applications shows them the company's list,
 *   which doesn't open a linked application yet.
 * - company: sent to the company member; /applications shows them the
 *   applications their company received.
 * - opportunity: sent to the creator. There is no single-application view
 *   yet, so /applications opens the opportunity over the Applications tab,
 *   which lists the application; the opportunity shows its status.
 */
const APPLICATION_LINKS = {
  applicationOffered: "offer",
  applicationOfferExpired: "offer",
  applicationReceived: "company",
  applicationDeclined: "company",
  applicationRejected: "opportunity",
  applicationOpportunityFull: "opportunity",
  applicationOpportunityClosed: "opportunity",
} as const satisfies Record<ApplicationNotificationType, "offer" | "company" | "opportunity">;

/**
 * Where each submission notification leads, a Record for the same reason.
 * - assignment: sent to the creator; the assignment shows the draft's review.
 * - company: sent to the company member to review a draft; /submissions is
 *   their review queue, which doesn't open a linked submission yet.
 */
const SUBMISSION_LINKS = {
  submissionApproved: "assignment",
  submissionChangesRequested: "assignment",
  submissionCreated: "company",
  submissionResubmitted: "company",
} as const satisfies Record<SubmissionNotificationType, "assignment" | "company">;

/**
 * Where each assignment notification leads, a Record for the same reason.
 * /assignments is a creator page, so no company notification links there.
 * - assignment: sent to the creator; the assignment's own page. Operators
 *   also get payoutDisputed and see a wrong-role message there until a page
 *   that serves both roles exists.
 * - applications: sent to the company member about a creator taking a spot:
 *   accepting their offer, claiming one, or accepting or declining its terms.
 *   They open /applications, like applicationDeclined.
 * - payouts: payoutPaymentFailed (to company admins) and the payout alerts
 *   sent to operators (the seed also shows these to the demo company admin).
 *   /payouts picks its view by role (arriving in a later PR).
 */
const ASSIGNMENT_LINKS = {
  applicationAccepted: "applications",
  assignmentCancelled: "assignment",
  assignmentClaimed: "applications",
  assignmentTermsAccepted: "applications",
  assignmentTermsDeclined: "applications",
  payoutStripeSetupNeeded: "assignment",
  payoutPaymentFailed: "payouts",
  payoutDisputed: "assignment",
  payoutChargedTwice: "payouts",
  payoutDisputeClosed: "payouts",
  payoutRefunded: "payouts",
} as const satisfies Record<AssignmentNotificationType, "assignment" | "applications" | "payouts">;

/**
 * The page a notification opens, or null when its target has no page yet.
 * Routes don't encode the viewer's role; each page decides what to show.
 * Query parameters open one item in a page's modal; the page reads them.
 */
export function notificationHref({
  type,
  target,
}: Pick<Doc<"notifications">, "type" | "target">): string | null {
  switch (target.kind) {
    case "application":
      switch (APPLICATION_LINKS[type as ApplicationNotificationType]) {
        case "offer":
          return `/applications?application=${encodeURIComponent(target.applicationId)}`;
        case "company":
          return "/applications";
        case "opportunity":
          return `/applications?opportunity=${encodeURIComponent(target.opportunityId)}`;
        default:
          // Only a row whose type doesn't match its target lands here.
          return null;
      }
    case "submission":
      switch (SUBMISSION_LINKS[type as SubmissionNotificationType]) {
        case "assignment":
          return `/assignments/${encodeURIComponent(target.assignmentId)}`;
        case "company":
          return "/submissions";
        default:
          return null;
      }
    case "assignment":
      switch (ASSIGNMENT_LINKS[type as AssignmentNotificationType]) {
        case "assignment":
          return `/assignments/${encodeURIComponent(target.assignmentId)}`;
        case "applications":
          return "/applications";
        case "payouts":
          return "/payouts";
        default:
          return null;
      }
    case "opportunity":
      // Only company members get opportunity notifications (opportunityClosed);
      // their opportunities sit under a campaign, which the target doesn't name.
      return "/campaigns";
    case "campaign":
      return `/campaigns/${encodeURIComponent(target.campaignId)}`;
    case "dispute":
      return null;
  }
}

/** Formats a creation time like Figma's "Nov 11 at 9:12pm", adding the year when it isn't this year's. */
export function formatNotificationTime(time: number, now = new Date()) {
  const date = new Date(time);
  const day = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  const clock = date
    .toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    .replace(/\s/g, "")
    .toLowerCase();
  return `${day} at ${clock}`;
}

/** Company activity uses relative time, with the prior calendar day labeled Yesterday. */
export function formatCompanyNotificationTime(time: number, now: number): string {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return new Date(time).toDateString() === yesterday.toDateString()
    ? "Yesterday"
    : formatRelativeTime(time, now);
}

/** The unread query stops counting at 100, which reads as "99+". */
export function formatUnreadCount(count: number) {
  return count > 99 ? "99+" : String(count);
}
