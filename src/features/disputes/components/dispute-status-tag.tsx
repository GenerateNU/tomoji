import { Tag } from "@/components/ui/badge";
import { disputeStatus, type DisputeView } from "../lib/dispute-labels";

/** The dispute's status as a tag, worded for the creator's or the company's side. */
export function DisputeStatusTag({
  dispute,
  viewer = "creator",
}: {
  dispute: DisputeView;
  viewer?: "creator" | "company";
}) {
  const { label, icon, tone } = disputeStatus(dispute, viewer);
  return (
    <Tag size="md" icon={icon} tone={tone}>
      {label}
    </Tag>
  );
}
