import type { Doc } from "@convex/_generated/dataModel";
import { formatRelativeTime } from "@/lib/relative-time";

export type CampaignTab = Doc<"campaigns">["status"];

/** The list's tabs, in order, with the statuses they show. */
export const CAMPAIGN_TABS: { value: CampaignTab; label: string }[] = [
  { value: "open", label: "Live" },
  { value: "draft", label: "Drafts" },
  { value: "paused", label: "Paused" },
  { value: "closed", label: "Ended" },
];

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
  return `Created ${formatRelativeTime(campaign._creationTime, now)}`;
}
