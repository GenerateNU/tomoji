"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { RiCheckLine } from "@remixicon/react";
import Link from "next/link";
import { IconContainer } from "@/components/icon-container";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";

/** Shown right after a campaign is created, pointing to its first opportunity. */
export function CampaignLiveModal({
  title,
  createHref,
  open,
  onOpenChange,
}: {
  title: string;
  createHref: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-[530px]">
        <div className="flex flex-col items-center gap-4 p-8 text-center">
          <IconContainer tone="success" icon={RiCheckLine} />
          <div className="flex flex-col gap-2">
            <DialogPrimitive.Title className="text-heading-sm text-gray-950">
              {title} is live!
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="text-body-sm text-gray-500">
              Creators can’t see a campaign on its own. Create an opportunity to reach creators and
              start receiving applications.
            </DialogPrimitive.Description>
          </div>
          <div className="flex gap-2 pt-2">
            <Button variant="secondary-subtle" onClick={() => onOpenChange(false)}>
              Not now
            </Button>
            <Button render={<Link href={createHref} />} nativeButton={false}>
              Create Opportunity
            </Button>
          </div>
        </div>
      </DialogContent>
    </DialogPrimitive.Root>
  );
}
