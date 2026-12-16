import type { FunctionReturnType } from "convex/server";
import type { Infer } from "convex/values";
import {
  RiArchiveLine,
  RiCheckLine,
  RiCloseLine,
  RiErrorWarningLine,
  RiTimeLine,
} from "@remixicon/react";
import type { api } from "@convex/_generated/api";
import type { disputeReason } from "@convex/schemas/disputes.schema";
import type { IconComponent } from "@/lib/icons";

export type DisputeView = FunctionReturnType<typeof api.disputes.get>;
type DisputeReason = Infer<typeof disputeReason>;

// Labels for every reason; creators also see disputes a company opened.
const REASON_LABELS: Record<DisputeReason, string> = {
  payoutAmount: "Incorrect payout amount",
  paymentNotReceived: "Payment not received",
  unfairReview: "Unfair submission review",
  deadline: "Deadline issue",
  missingDisclosure: "Missing disclosure",
  publishedWithoutApproval: "Published without approval",
  productMisuse: "Product misuse",
  postRemoved: "Post removed",
  other: "Other",
};

/** `customReason` for "other", else the reason's label. */
export function disputeTitle(dispute: Pick<DisputeView, "reason" | "customReason">): string {
  return dispute.reason === "other" && dispute.customReason
    ? dispute.customReason
    : REASON_LABELS[dispute.reason];
}

/** Who opened the dispute: the company's name, or the creator's. */
export function openedByLabel(
  dispute: Pick<DisputeView, "openedByRole" | "companyName" | "creatorName">,
): string {
  switch (dispute.openedByRole) {
    case "company":
      return dispute.companyName;
    case "creator":
      return dispute.creatorName ?? "The creator";
    case "operator":
      return "Ohani";
  }
}

type DisputeStatus = {
  label: string;
  icon: IconComponent;
  tone?: "neutral" | "primary" | "destructive";
};

/**
 * "Action needed" while the caller has something to do (the server decides,
 * see `actionNeeded`), "Under review" while open otherwise, else the outcome.
 * An approval is the hi-fi's blue check on both sides.
 */
export function disputeStatus(dispute: DisputeView): DisputeStatus {
  if (dispute.status === "open") {
    return dispute.actionNeeded
      ? {
          label: "Action needed",
          icon: RiErrorWarningLine,
          tone: "destructive",
        }
      : { label: "Under review", icon: RiTimeLine };
  }
  switch (dispute.outcome) {
    case "approved":
      return { label: "Approved", icon: RiCheckLine, tone: "primary" };
    case "denied":
      return { label: "Denied", icon: RiCloseLine };
    case "closed":
      return { label: "Closed", icon: RiArchiveLine };
  }
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

/** "November 11, 2026". */
export function formatDisputeDate(timestamp: number): string {
  return dateFormat.format(timestamp);
}

const shortDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/** "Nov 29, 2026". */
export function formatShortDisputeDate(timestamp: number): string {
  return shortDateFormat.format(timestamp);
}

/**
 * Names a post in the dispute modal: "@handle · Dec 3, 2026".
 * Uses the day it went live, or the day the link was added before it's verified.
 */
export function postLabel(post: { url: string; postedAt?: number; _creationTime: number }) {
  const handle = /^https:\/\/x\.com\/([^/]+)\/status\//.exec(post.url)?.[1];
  const day = shortDateFormat.format(post.postedAt ?? post._creationTime);
  return `${handle ? `@${handle}` : "X post"} · ${day}`;
}
