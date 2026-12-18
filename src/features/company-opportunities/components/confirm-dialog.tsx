"use client";

import type { ComponentProps } from "react";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A short yes/no question before a lifecycle change. It stays open while the
 * change is saving and shows a failure inline, so it can be retried.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Yes",
  cancelLabel = "Cancel",
  confirmVariant = "primary",
  cancelVariant = "secondary-ghost",
  pendingLabel = "Saving…",
  pending,
  error,
  onConfirm,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: ComponentProps<typeof Button>["variant"];
  cancelVariant?: ComponentProps<typeof Button>["variant"];
  /** Replaces the confirm label while the change saves. */
  pendingLabel?: string;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  className?: string;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
      title={title}
      className={cn("sm:max-w-md", className)}
      footer={
        <>
          <Button variant={cancelVariant} onClick={() => onOpenChange(false)} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button variant={confirmVariant} onClick={onConfirm} disabled={pending}>
            {pending ? pendingLabel : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-body-sm text-gray-500">{description}</p>
        {error && (
          <p role="alert" className="text-body-sm text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
