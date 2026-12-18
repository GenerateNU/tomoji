"use client";

import type { Id } from "@convex/_generated/dataModel";
import { toast } from "sonner";
import { CreateDisputeModal } from "@/features/disputes/components/create-dispute-modal";

/** Pins the existing evidence flow to this post; the server rechecks company-admin access. */
export function AnalyticsDisputeDialog({
  assignmentId,
  postId,
  creatorName,
  open,
  onOpenChange,
}: {
  assignmentId: Id<"assignments">;
  postId: Id<"posts">;
  /** Named in the confirmation, as on the Disputes page. */
  creatorName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CreateDisputeModal
      open={open}
      onOpenChange={onOpenChange}
      target={{ assignmentId, postId, label: "This post’s assignment" }}
      onCreated={() => {
        onOpenChange(false);
        toast.success(
          <>
            Dispute for <span className="font-medium">{creatorName}</span> was successfully
            submitted
          </>,
        );
      }}
    />
  );
}
