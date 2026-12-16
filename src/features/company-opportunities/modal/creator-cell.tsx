"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { CreatorAvatar } from "@/components/creator-avatar";
import { Avatar } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";

function Layout({
  avatar,
  name,
  secondary,
}: {
  avatar: ReactNode;
  name: ReactNode;
  secondary?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="shrink-0 max-sm:hidden">{avatar}</span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{name}</span>
        {secondary ? (
          <span className="truncate text-body-sm text-gray-500">{secondary}</span>
        ) : null}
      </div>
    </div>
  );
}

function CreatorName({
  creatorId,
  secondary,
}: {
  creatorId: Id<"creators">;
  secondary?: ReactNode;
}) {
  const creator = useQuery(api.creators.get, { creatorId });
  if (creator === undefined) {
    return (
      <Layout
        avatar={<Skeleton className="size-8 rounded-full" />}
        name={
          <>
            <span className="sr-only">Loading creator…</span>
            <Skeleton className="h-4 w-28" />
          </>
        }
      />
    );
  }
  const name = `${creator.firstName} ${creator.lastName}`.trim() || creator.email;
  return (
    <Layout
      avatar={<CreatorAvatar name={name} mediaId={creator.profilePictureMediaId} />}
      name={name}
      secondary={secondary}
    />
  );
}

/**
 * A creator's initials and name for a table row whose own query has only the
 * creator's id, so each cell reads the profile; Convex shares the subscription
 * between rows for the same creator. A creator the company can no longer see
 * (deactivated, or private) falls back to a placeholder instead of failing the
 * whole table.
 */
export function CreatorCell({
  creatorId,
  secondary,
}: {
  creatorId: Id<"creators">;
  secondary?: ReactNode;
}) {
  return (
    <ErrorBoundary
      key={creatorId}
      fallback={() => (
        <Layout
          avatar={<Avatar size={32} tone="neutral" />}
          name={<span className="text-gray-500">Unavailable creator</span>}
          secondary={secondary}
        />
      )}
    >
      <CreatorName creatorId={creatorId} secondary={secondary} />
    </ErrorBoundary>
  );
}

/**
 * A creator's picture (or initials), name and @handle for a row that already
 * carries them.
 * A null creator is one the company can no longer see (deactivated or private),
 * shown as a placeholder.
 */
export function CreatorIdentityCell({
  creator,
}: {
  creator: {
    name: string;
    handle: string | null;
    pictureId?: Id<"mediaUploads">;
  } | null;
}) {
  return (
    <Layout
      avatar={
        creator ? (
          <CreatorAvatar name={creator.name} mediaId={creator.pictureId} tone="neutral" />
        ) : (
          <Avatar size={32} />
        )
      }
      name={creator ? creator.name : <span className="text-gray-500">Unavailable creator</span>}
      secondary={creator?.handle ? `@${creator.handle}` : undefined}
    />
  );
}
