"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { ReactNode } from "react";
import { CreatorAvatar } from "@/components/creator-avatar";
import { useMe } from "@/features/users/hooks/use-me";
import { cn } from "@/lib/utils";
import { VideoSkeleton } from "./video-preview";

/** Shows the creator’s submitted or in-progress X content. */
export function SubmissionPreview({
  caption,
  children,
  placeholder = false,
  compact = false,
}: {
  caption?: string;
  children?: ReactNode;
  placeholder?: boolean;
  compact?: boolean;
}) {
  const me = useMe();
  const account = useQuery(api.xAccounts.me);
  const name = (me?.synced && [me.firstName, me.lastName].filter(Boolean).join(" ")) || "You";

  return (
    <div className="space-y-4 rounded-lg bg-gray-0 p-4 shadow-raised">
      <div className={cn("flex items-center", compact ? "gap-3" : "gap-2.5")}>
        <span aria-hidden>
          <CreatorAvatar
            size={48}
            name={name}
            mediaId={me?.synced ? me.profilePictureMediaId : undefined}
          />
        </span>
        <div className="min-w-0">
          <p className="text-body-lg font-medium wrap-anywhere">{name}</p>
          {account?.username && (
            <p
              className={cn(
                "wrap-anywhere text-gray-500",
                compact ? "text-body-xs" : "text-body-sm",
              )}
            >
              @{account.username}
            </p>
          )}
        </div>
      </div>
      {caption?.trim() ? (
        <p
          className={cn(
            "break-words whitespace-pre-wrap",
            compact ? "text-body-xs" : "text-body-sm",
          )}
        >
          {caption}
        </p>
      ) : (
        placeholder && (
          <div className="space-y-1.5" aria-hidden>
            <div className="h-3 rounded-full bg-gray-50" />
            <div className="h-3 w-[54%] rounded-full bg-gray-50" />
          </div>
        )
      )}
      {children ?? (placeholder && <VideoSkeleton />)}
    </div>
  );
}
