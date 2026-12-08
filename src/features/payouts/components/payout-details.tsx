"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import type { ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * The creator's full name, or undefined while it loads. Throws for a creator who
 * is deactivated or no longer visible, so render it behind an `ErrorBoundary`.
 */
export function useCreatorName(creatorId: Id<"creators">): string | undefined {
  const creator = useQuery(api.creators.get, { creatorId });
  if (creator === undefined) return undefined;
  return `${creator.firstName} ${creator.lastName}`.trim() || creator.email;
}

/**
 * The large avatar and name at the top of the earnings and receipt modals.
 * `creators.get` throws for a creator who was deactivated or is no longer
 * visible, so the name is read behind a boundary that falls back to
 * "Unavailable creator", as `CreatorCell` does, and the rest of the modal
 * still renders.
 */
export function CreatorHeading({ creatorId }: { creatorId: Id<"creators"> }) {
  return (
    <ErrorBoundary
      key={creatorId}
      fallback={() => (
        <div className="flex items-center gap-4">
          <Avatar size={48} />
          <p className="text-heading-sm text-gray-500">Unavailable creator</p>
        </div>
      )}
    >
      <CreatorHeadingName creatorId={creatorId} />
    </ErrorBoundary>
  );
}

function CreatorHeadingName({ creatorId }: { creatorId: Id<"creators"> }) {
  const name = useCreatorName(creatorId);
  if (name === undefined) {
    return (
      <div className="flex items-center gap-4">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="h-6 w-40" />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-4">
      <Avatar size={48} initials={getInitials(name)} />
      <p className="text-heading-sm text-gray-950">{name}</p>
    </div>
  );
}

/** Label-value rows separated by rules, as in the receipt designs. */
export function DetailList({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col divide-y divide-gray-100">{children}</dl>;
}

export function DetailRow({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-body text-gray-500">{label}</dt>
      <dd className={cn("text-right text-body text-gray-950", mono && "font-mono text-body-sm")}>
        {children}
      </dd>
    </div>
  );
}
