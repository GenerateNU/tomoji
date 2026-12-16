"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useCallback, useState } from "react";
import { MediaGallery, type GalleryFile } from "@/components/media-gallery";
import { MediaTile, type LoadedMedia } from "@/components/media-tile";

export function DisputeEvidence({
  disputeId,
  mediaIds,
  onViewerChange,
}: {
  disputeId: Id<"disputes">;
  mediaIds: Id<"mediaUploads">[];
  /** Told when the full-screen viewer opens or closes, so the modal can step aside. */
  onViewerChange?: (open: boolean) => void;
}) {
  const getEvidence = useAction(api.media.getDisputeEvidence);
  // Loaded files by id, so the viewer can step through every file.
  const [loaded, setLoaded] = useState<Record<string, LoadedMedia>>({});
  const [viewing, setViewingIndex] = useState<number | null>(null);
  const setViewing = (index: number | null) => {
    setViewingIndex(index);
    onViewerChange?.(index !== null);
  };

  // The backend doesn't store file names, so tiles are numbered.
  const label = (mediaId: Id<"mediaUploads">) => `File ${mediaIds.indexOf(mediaId) + 1}`;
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
    <section aria-labelledby="dispute-evidence" className="flex flex-col gap-3">
      <h3 id="dispute-evidence" className="text-body font-medium text-gray-500">
        Evidence
      </h3>
      <ul className="flex flex-wrap gap-3">
        {mediaIds.map((mediaId) => (
          <li key={mediaId}>
            <MediaTile
              mediaKey={mediaId}
              label={label(mediaId)}
              load={() => getEvidence({ disputeId, mediaId })}
              onLoaded={(file) => onLoaded(mediaId, file)}
              onOpen={() => setViewing(files.findIndex((file) => file.mediaId === mediaId))}
            />
          </li>
        ))}
      </ul>
      <MediaGallery images={files} index={viewing} onIndexChange={setViewing} />
    </section>
  );
}
