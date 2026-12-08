import type { Doc } from "@convex/_generated/dataModel";

type StatusTag = { label: string; tone: "primary" | "neutral" | "destructive" };

const APPLICATION: Record<Doc<"applications">["status"], StatusTag> = {
  // Figma's "Needs review": the only status waiting on the company.
  pending: { label: "Needs review", tone: "primary" },
  offered: { label: "Offer sent", tone: "neutral" },
  accepted: { label: "Accepted", tone: "neutral" },
  declined: { label: "Declined", tone: "neutral" },
  rejected: { label: "Rejected", tone: "neutral" },
  offerExpired: { label: "Offer expired", tone: "neutral" },
  opportunityFull: { label: "Opportunity full", tone: "neutral" },
  opportunityClosed: { label: "Opportunity closed", tone: "neutral" },
};

export function applicationStatusTag(status: Doc<"applications">["status"]): StatusTag {
  return APPLICATION[status];
}
