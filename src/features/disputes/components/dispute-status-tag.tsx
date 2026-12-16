import { Tag } from "@/components/ui/badge";
import { disputeStatus, type DisputeView } from "../lib/dispute-labels";

/** The dispute's status as a tag. `actionNeeded` already reflects whose turn it is. */
export function DisputeStatusTag({ dispute }: { dispute: DisputeView }) {
  const { label, icon, tone } = disputeStatus(dispute);
  return (
    <Tag size="md" icon={icon} tone={tone}>
      {label}
    </Tag>
  );
}
