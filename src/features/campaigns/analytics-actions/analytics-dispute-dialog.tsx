"use client";

import type { Id } from "@convex/_generated/dataModel";
import { CreateDisputeModal } from "@/features/disputes/components/create-dispute-modal";

/** Pins the existing evidence flow to this post; the server rechecks company-admin access. */
export function AnalyticsDisputeDialog({
  assignmentId,
  postId,
  open,
  onOpenChange,
}: {
  assignmentId: Id<"assignments">;
  postId: Id<"posts">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <CreateDisputeModal
      open={open}
      onOpenChange={onOpenChange}
      target={{ assignmentId, postId, label: "This post’s assignment" }}
      onCreated={() => onOpenChange(false)}
    />
  );
}
