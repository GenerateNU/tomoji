"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { MediaGallery, type GalleryFile } from "@/components/media-gallery";
import { MediaTile, type LoadedMedia } from "@/components/media-tile";

/**
 * The reference files the company attached to this deliverable. They load
 * themselves: a creator should see what they are being asked to match without
 * opening each one first.
 */
export function AssignmentExamples({
  deliverableId,
  mediaIds,
}: {
  deliverableId: Id<"deliverables">;
  mediaIds: Id<"mediaUploads">[];
}) {
  const getExample = useAction(api.media.getDeliverableExample);
  const [loaded, setLoaded] = useState<Record<string, LoadedMedia>>({});
  const [viewing, setViewing] = useState<number | null>(null);

  const label = (mediaId: Id<"mediaUploads">) => `Example ${mediaIds.indexOf(mediaId) + 1}`;
  // Only the files that arrived, so the viewer never steps onto a blank.
  const files: (GalleryFile & { mediaId: Id<"mediaUploads"> })[] = mediaIds.flatMap((mediaId) => {
    const file = loaded[mediaId];
    return file
      ? [{ mediaId, url: file.url, label: label(mediaId), kind: file.image ? "image" : "pdf" }]
      : [];
  });
  const onLoaded = useCallback((mediaId: Id<"mediaUploads">, file: LoadedMedia) => {
    setLoaded((current) => ({ ...current, [mediaId]: file }));
  }, []);

  return (
    <div className="space-y-2">
      <h3 className="text-body-sm font-medium text-gray-500">Examples</h3>
      <ul className="flex flex-wrap gap-3">
        {mediaIds.map((mediaId) => (
          <li key={mediaId}>
            <MediaTile
              mediaKey={mediaId}
              label={label(mediaId)}
              load={() => getExample({ deliverableId, mediaId })}
              onLoaded={(file) => onLoaded(mediaId, file)}
              onOpen={() => setViewing(files.findIndex((file) => file.mediaId === mediaId))}
            />
          </li>
        ))}
      </ul>
      <MediaGallery images={files} index={viewing} onIndexChange={setViewing} />
    </div>
  );
}
