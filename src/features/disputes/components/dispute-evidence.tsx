"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiExpandDiagonalLine, RiFileTextLine, RiRefreshLine } from "@remixicon/react";
import { useAction } from "convex/react";
import { useCallback, useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { EvidenceGallery, type GalleryImage } from "./evidence-gallery";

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
  // Loaded files by id, so the viewer can step through every file.
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [viewing, setViewingIndex] = useState<number | null>(null);
  const setViewing = (index: number | null) => {
    setViewingIndex(index);
    onViewerChange?.(index !== null);
  };
  const labelOf = (mediaId: Id<"mediaUploads">) => `File ${mediaIds.indexOf(mediaId) + 1}`;
  const images: (GalleryImage & { mediaId: Id<"mediaUploads"> })[] = mediaIds.flatMap((mediaId) => {
    const file = loaded[mediaId];
    return file
      ? [
          {
            mediaId,
            url: file.url,
            label: labelOf(mediaId),
            kind: file.image ? "image" : "pdf",
          } as const,
        ]
      : [];
  });
  const onLoaded = useCallback((mediaId: Id<"mediaUploads">, file: Loaded) => {
    setLoaded((current) => ({ ...current, [mediaId]: file }));
  }, []);

  return (
    <section aria-labelledby="dispute-evidence" className="flex flex-col gap-3">
      <h3 id="dispute-evidence" className="text-body font-medium text-gray-500">
        Evidence
      </h3>
      <ul className="flex flex-wrap gap-3">
        {mediaIds.map((mediaId, index) => (
          <li key={mediaId}>
            <EvidenceTile
              disputeId={disputeId}
              mediaId={mediaId}
              label={`File ${index + 1}`}
              onLoaded={onLoaded}
              onOpen={() => setViewing(images.findIndex((image) => image.mediaId === mediaId))}
            />
          </li>
        ))}
      </ul>
      <EvidenceGallery images={images} index={viewing} onIndexChange={setViewing} />
    </section>
  );
}

type Loaded = { url: string; image: boolean };

// The backend doesn't store file names, so tiles are numbered.
function EvidenceTile({
  disputeId,
  mediaId,
  label,
  onLoaded,
  onOpen,
}: {
  disputeId: Id<"disputes">;
  mediaId: Id<"mediaUploads">;
  label: string;
  onLoaded: (mediaId: Id<"mediaUploads">, file: Loaded) => void;
  onOpen: () => void;
}) {
  const getEvidence = useAction(api.media.getDisputeEvidence);
  const [file, setFile] = useState<Loaded>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    getEvidence({ disputeId, mediaId }).then(
      ({ bytes, contentType }) => {
        url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
        if (cancelled) URL.revokeObjectURL(url);
        else {
          const loaded = { url, image: contentType.startsWith("image/") };
          setFile(loaded);
          onLoaded(mediaId, loaded);
        }
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [getEvidence, disputeId, mediaId, attempt, onLoaded]);

  const tile = "relative flex size-32 overflow-hidden rounded-lg bg-gray-100";
  const caption = (
    <span className="absolute inset-x-1.5 bottom-1.5 truncate text-body-xs text-gray-500">
      {label}
    </span>
  );

  if (failed) {
    return (
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}
        className={cn(tile, "cursor-pointer items-center justify-center", focusRing)}
      >
        <span className="flex flex-col items-center gap-1 text-body-xs text-gray-700">
          <RiRefreshLine {...iconProps} />
          Retry
        </span>
        <span className="sr-only">loading {label}</span>
      </button>
    );
  }
  if (!file) return <Skeleton className="size-32 rounded-lg" aria-label={`Loading ${label}`} />;

  // PDFs open in a new tab; images show here, with a hover button to see them full size.
  // PDFs open in the same viewer as images, from a file-icon tile.
  if (!file.image) {
    return (
      <button
        type="button"
        aria-label={`Open ${label}`}
        onClick={onOpen}
        className={cn(tile, "cursor-pointer", focusRing)}
      >
        <RiFileTextLine size={32} aria-hidden className="m-auto text-gray-500" />
        {caption}
      </button>
    );
  }

  // The whole tile opens the gallery; the expand icon shows on hover as the cue.
  return (
    <button
      type="button"
      aria-label={`Expand ${label}`}
      onClick={onOpen}
      className={cn(tile, "group cursor-pointer", focusRing)}
    >
      {/* A blob URL from an authorized read; next/image can't optimize it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={file.url} alt={label} className="size-full object-cover" />
      <span
        aria-hidden
        className="absolute right-2 bottom-2 flex size-7 items-center justify-center rounded-md bg-gray-0 text-gray-950 opacity-0 shadow-overlay transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        <RiExpandDiagonalLine {...iconProps} />
      </span>
    </button>
  );
}
