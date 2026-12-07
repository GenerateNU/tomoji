import type { Doc } from "@convex/_generated/dataModel";
import { formatRelativeTime } from "@/lib/relative-time";

export type OpportunityTab = Doc<"opportunities">["status"];

/** The campaign page's tabs, in order. */
export const OPPORTUNITY_TABS: { value: OpportunityTab; label: string }[] = [
  { value: "open", label: "Live" },
  { value: "draft", label: "Drafts" },
  { value: "paused", label: "Paused" },
  { value: "closed", label: "Past" },
];

/** A row's status tag; live opportunities have none. */
export function opportunityStatusLabel(status: OpportunityTab): string | null {
  return { draft: "Draft", open: null, paused: "Paused", closed: "Ended" }[status];
}

/** "12", or "100+" when capped. */
export function opportunityCountLabel(count: { value: number; capped: boolean }): string {
  return count.capped ? `${count.value}+` : String(count.value);
}

/** "Began 4 weeks ago", "Paused · began 3 days ago", "Ended 2 days ago": a card's second line. */
export function opportunityTiming(
  opportunity: Pick<Doc<"opportunities">, "status" | "_creationTime" | "deadline">,
  now: number,
): string {
  const created = formatRelativeTime(opportunity._creationTime, now);
  switch (opportunity.status) {
    case "draft":
      return `Draft · created ${created}`;
    case "paused":
      return `Paused · began ${created}`;
    case "closed":
      // A manual close has no recorded time; only a passed deadline dates it.
      return opportunity.deadline <= now
        ? `Ended ${formatRelativeTime(opportunity.deadline, now)}`
        : "Ended early";
    default:
      return `Began ${created}`;
  }
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;

/** "Created this week", "Created 2 weeks ago", then months. */
export function opportunityCreated(createdAt: number, now: number): string {
  const age = now - createdAt;
  const weeks = Math.floor(age / WEEK);
  if (weeks < 1) return "Created this week";
  if (age < 30 * DAY) return `Created ${weeks} ${weeks === 1 ? "week" : "weeks"} ago`;
  return `Created ${formatRelativeTime(createdAt, now)}`;
}
