"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useCallback } from "react";
import { CompanyAvatar } from "@/components/ui/avatar";
import { usePrivateImage } from "@/hooks/use-private-image";

/**
 * A brief's first example file as the row's picture, falling back to its
 * initial. Deliverables carry no video of their own, so the examples the
 * company attached are the only media a row can show. A PDF has no frame to
 * draw, and `usePrivateImage` reports it as a failed decode, which lands on the
 * same initial.
 */
export function DeliverableThumbnail({
  deliverableId,
  title,
  exampleMediaIds,
}: {
  deliverableId: Id<"deliverables">;
  title: string;
  exampleMediaIds?: Id<"mediaUploads">[];
}) {
  const getExample = useAction(api.media.getDeliverableExample);
  // usePrivateImage refetches whenever this changes, so it is pinned to the
  // deliverable rather than rebuilt on every render.
  const getImage = useCallback(
    ({ mediaId }: { mediaId: Id<"mediaUploads"> }) => getExample({ deliverableId, mediaId }),
    [getExample, deliverableId],
  );
  // Not `shared`: that cache never evicts, and an example runs to 10 MiB with
  // a different one per row. Mount-owned means the URL is revoked on unmount,
  // at the cost of refetching when a row comes back.
  const image = usePrivateImage(exampleMediaIds?.[0], getImage);
  return (
    <CompanyAvatar size={32} src={image.url} initials={title.trim().charAt(0).toUpperCase()} />
  );
}
