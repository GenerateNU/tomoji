"use client";

import { api } from "@convex/_generated/api";
import { RiFileCopyLine, RiMoreLine, RiUser3Line } from "@remixicon/react";
import { useConvex } from "convex/react";
import { useRef, type RefObject } from "react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/errors";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import type { CreatorRow } from "../lib/creator-rows";

/**
 * The "…" menu on a creator row: open their profile or copy their email. The
 * email lives on the profile, so it is fetched once when the menu opens and
 * the copy click waits for it instead of reading it per row.
 */
export function CreatorRowActions({
  row,
  onViewProfile,
}: {
  row: CreatorRow;
  onViewProfile: (row: CreatorRow, trigger: RefObject<HTMLElement | null>) => void;
}) {
  const convex = useConvex();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const profile = useRef<ReturnType<typeof readProfile> | null>(null);

  function readProfile() {
    return convex.query(api.creators.get, { creatorId: row.creatorId });
  }

  function prefetch(open: boolean) {
    if (!open) {
      // The next open refetches, so a stale email or failed read isn't replayed.
      profile.current = null;
      return;
    }
    if (profile.current !== null) return;
    const pending = readProfile();
    profile.current = pending;
    // The copy click reports the failure; this only stops an unhandled rejection
    // and drops the failed read so the click refetches.
    pending.catch(() => {
      if (profile.current === pending) profile.current = null;
    });
  }

  async function copyEmail() {
    let readError: unknown;
    try {
      const read = (profile.current ?? readProfile()).catch((caught: unknown) => {
        readError = caught;
        throw caught;
      });
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        // Safari only allows the write inside the click, so hand it the pending email.
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": read.then((creator) => new Blob([creator.email], { type: "text/plain" })),
          }),
        ]);
      } else {
        const creator = await read;
        await navigator.clipboard.writeText(creator.email);
      }
      toast.success("Email copied");
    } catch {
      // A failed read should be retried on the next open, not replayed from the ref.
      profile.current = null;
      toast.error(
        readError === undefined
          ? "Couldn't copy the email"
          : errorMessage(readError, {
              not_found: "This creator is no longer available",
            }),
      );
    }
  }

  return (
    <DropdownMenu onOpenChange={prefetch}>
      <DropdownMenuTrigger
        ref={triggerRef}
        aria-label={`Actions for ${row.creatorName}`}
        className={cn(
          "flex size-8 cursor-pointer items-center justify-center rounded-sm text-gray-700 hover:bg-gray-50 data-popup-open:bg-gray-50",
          focusRing,
        )}
      >
        <RiMoreLine {...iconProps} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem icon={RiUser3Line} onClick={() => onViewProfile(row, triggerRef)}>
          View profile
        </DropdownMenuItem>
        <DropdownMenuItem icon={RiFileCopyLine} onClick={() => void copyEmail()}>
          Copy email
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
