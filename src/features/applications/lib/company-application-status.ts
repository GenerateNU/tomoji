import type { Doc } from "@convex/_generated/dataModel";

export type CompanyApplicationTab = "applications" | "offers" | "archived";

type StatusTag = { label: string; tone: "primary" | "neutral" | "destructive" };

/**
 * Labels for the company's own applications page.
 *
 * Deliberately not the opportunity modal's map: that surface calls a pending
 * application "Needs review", which is its Figma. Here it is "Applied".
 */
const LABELS: Record<Doc<"applications">["status"], StatusTag> = {
  // Tones follow the hi-fi: waiting on the company or agreed reads blue,
  // waiting on the creator reads gray, and a refusal reads red.
  pending: { label: "Applied", tone: "primary" },
  offered: { label: "Offer sent", tone: "neutral" },
  accepted: { label: "Accepted", tone: "primary" },
  declined: { label: "Declined", tone: "destructive" },
  rejected: { label: "Rejected", tone: "destructive" },
  offerExpired: { label: "Offer expired", tone: "neutral" },
  opportunityFull: { label: "Opportunity full", tone: "neutral" },
  opportunityClosed: { label: "Opportunity closed", tone: "neutral" },
};

/** "Dec 2, 2026", as in the hi-fi. */
export function formatAppliedDate(appliedAt: number): string {
  return new Date(appliedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function companyApplicationStatusTag(status: Doc<"applications">["status"]): StatusTag {
  return LABELS[status];
}

/** The statuses a tab can be filtered down to, in the order they are offered. */
export const TAB_STATUSES: Record<CompanyApplicationTab, Doc<"applications">["status"][]> = {
  applications: ["pending"],
  offers: ["offered", "accepted"],
  archived: ["rejected", "declined", "offerExpired", "opportunityFull", "opportunityClosed"],
};

export function statusOptions(tab: CompanyApplicationTab) {
  return TAB_STATUSES[tab].map((status) => ({
    value: status,
    label: companyApplicationStatusTag(status).label,
  }));
}

/** "8", or "99+" when counting stopped at the cap. */
export function tabCountLabel(count: { count: number; isCapped: boolean }): string {
  return count.isCapped ? `${count.count}+` : String(count.count);
}
