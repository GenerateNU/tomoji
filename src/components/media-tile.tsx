"use client";

import { RiExpandDiagonalLine, RiFileTextLine, RiRefreshLine } from "@remixicon/react";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { iconProps } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

export type LoadedMedia = { url: string; image: boolean };

const tileClass = "relative flex size-32 overflow-hidden rounded-lg bg-gray-100";

/**
 * A private image or PDF, fetched as soon as the tile is rendered and shown as
 * a thumbnail that opens the full-screen viewer. S3 never gives the browser
 * read access, so the bytes come back through a Convex action and become a
 * blob URL that is revoked with the tile.
 *
 * `mediaKey` is what a reload keys on; `load` is read through a ref, so a
 * caller re-rendering with a new closure does not refetch.
 */
export function MediaTile({
  mediaKey,
  label,
  load,
  onLoaded,
  onOpen,
}: {
  mediaKey: string;
  label: string;
  load: () => Promise<{ bytes: ArrayBuffer; contentType: string }>;
  onLoaded?: (file: LoadedMedia) => void;
  onOpen: () => void;
}) {
  const [file, setFile] = useState<LoadedMedia>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef({ load, onLoaded });
  useEffect(() => {
    latest.current = { load, onLoaded };
  });

  useEffect(() => {
    let cancelled = false;
    let url: string | undefined;
    latest.current.load().then(
      ({ bytes, contentType }) => {
        url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
        if (cancelled) URL.revokeObjectURL(url);
        else {
          const loaded = { url, image: contentType.startsWith("image/") };
          setFile(loaded);
          latest.current.onLoaded?.(loaded);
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
  }, [mediaKey, attempt]);

  if (failed)
    return (
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}
        className={cn(tileClass, "cursor-pointer items-center justify-center", focusRing)}
      >
        <span className="flex flex-col items-center gap-1 text-body-xs text-gray-700">
          <RiRefreshLine {...iconProps} />
          Retry
        </span>
        <span className="sr-only">loading {label}</span>
      </button>
    );

  if (!file) return <Skeleton className="size-32 rounded-lg" aria-label={`Loading ${label}`} />;

  // PDFs open in the same viewer as images, from a file-icon tile.
  if (!file.image)
    return (
      <button
        type="button"
        aria-label={`Open ${label}`}
        onClick={onOpen}
        className={cn(tileClass, "cursor-pointer", focusRing)}
      >
        <RiFileTextLine size={32} aria-hidden className="m-auto text-gray-500" />
        <span className="absolute inset-x-1.5 bottom-1.5 truncate text-body-xs text-gray-500">
          {label}
        </span>
      </button>
    );

  // The whole tile opens the gallery; the expand icon shows on hover as the cue.
  return (
    <button
      type="button"
      aria-label={`Expand ${label}`}
      onClick={onOpen}
      className={cn(tileClass, "group cursor-pointer", focusRing)}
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
