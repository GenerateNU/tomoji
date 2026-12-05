import type { Doc } from "@convex/_generated/dataModel";
import { formatRelativeTime } from "@/lib/relative-time";

/** Campaigns aren't paused from the app, only their opportunities. */
export type CampaignTab = Exclude<Doc<"campaigns">["status"], "paused">;

/** The list's tabs, in order, with the statuses they show. */
export const CAMPAIGN_TABS: { value: CampaignTab; label: string }[] = [
  { value: "open", label: "Live" },
  { value: "draft", label: "Drafts" },
  { value: "closed", label: "Past" },
];

/** A card's status tag. */
export function campaignStatusLabel(status: Doc<"campaigns">["status"]): string {
  return { draft: "Draft", open: "Live", paused: "Paused", closed: "Ended" }[status];
}

/** "12", or "100+" when capped. */
export function campaignCountLabel(count: { value: number; capped: boolean }): string {
  return count.capped ? `${count.value}+` : String(count.value);
}

/** Recorded creation or closure, never a retired planned start or end. */
export function campaignTiming(
  campaign: Pick<Doc<"campaigns">, "status" | "_creationTime" | "closedAt">,
  now: number,
): string {
  if (campaign.status === "closed") {
    return campaign.closedAt === undefined
      ? "Ended"
      : `Ended ${formatRelativeTime(campaign.closedAt, now)}`;
  }
  if (campaign.status === "draft") return "Not published yet";
  return `Created ${formatRelativeTime(campaign._creationTime, now)}`;
}
