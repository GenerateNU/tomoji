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

/** "Began 4 weeks ago", "Not published yet": the card's second line. */
export function campaignTiming(
  campaign: Pick<Doc<"campaigns">, "status" | "startsAt" | "endsAt">,
  now: number,
): string {
  if (campaign.status === "closed") {
    return `Ended ${formatRelativeTime(campaign.endsAt ?? now, now)}`;
  }
  if (campaign.status === "draft") return "Not published yet";
  if (campaign.startsAt > now) return `Starts ${formatRelativeTime(campaign.startsAt, now)}`;
  return `Began ${formatRelativeTime(campaign.startsAt, now)}`;
}
