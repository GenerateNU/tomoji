"use client";

import type { Id } from "@convex/_generated/dataModel";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";

/**
 * A creator's picture, falling back to their initials while it loads or if it
 * can't be read. Every row of the same creator shares one fetch.
 *
 * This exists because the hook can't be called inside a `.map()`, so each
 * table that shows creators would otherwise grow its own wrapper — and several
 * of them simply dropped the picture instead.
 */
export function CreatorAvatar({
  name,
  mediaId,
  size = 32,
  tone,
  className,
}: {
  name: string;
  /** Absent when the creator never uploaded one, or the view doesn't join it. */
  mediaId?: Id<"mediaUploads"> | null;
  size?: 24 | 32 | 40 | 48 | 64;
  tone?: "primary" | "neutral";
  className?: string;
}) {
  const picture = useProfilePicture(mediaId ?? undefined, { shared: true });
  return (
    <Avatar
      size={size}
      tone={tone}
      src={picture.url}
      initials={name.trim() ? getInitials(name) : undefined}
      className={className}
    />
  );
}
