"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiPlayCircleLine, RiPlayFill, RiVideoOffLine } from "@remixicon/react";
import { useAction } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { useInView } from "@/hooks/use-in-view";
import { cn } from "@/lib/utils";

/**
 * A still frame of a private video, for tiles that open the video somewhere
 * else. The `#t=0.1` fragment makes the browser paint a frame from the metadata
 * it loads anyway, so no poster image has to be generated and stored.
 *
 * Nothing is fetched until the tile nears the viewport: a table of these would
 * otherwise sign a URL and read a file header for every row at once.
 *
 * `mediaId` is null for a post whose draft carried no video; while the URL
 * loads, and if it or the video fails, a placeholder stands in for the frame.
 */
export function VideoThumbnail({
  mediaId,
  className,
}: {
  mediaId: Id<"mediaUploads"> | null;
  className?: string;
}) {
  const getVideoUrl = useAction(api.media.getVideoUrl);
  const [ref, seen] = useInView<HTMLSpanElement>();
  // Keyed by media so a tile swapping to another post drops the old frame
  // without an extra render to clear it. No `url` means the load failed.
  const [result, setResult] = useState<{ mediaId: Id<"mediaUploads">; url?: string }>();

  // Held in a ref so only the media starts a new request, never a re-render
  // that happened to hand back a different function.
  const request = useRef(getVideoUrl);
  useEffect(() => {
    request.current = getVideoUrl;
  });

  useEffect(() => {
    if (mediaId === null || !seen) return;
    let stale = false;
    void request.current({ mediaId }).then(
      ({ url }) => {
        if (!stale) setResult({ mediaId, url: `${url}#t=0.1` });
      },
      () => {
        if (!stale) setResult({ mediaId });
      },
    );
    return () => {
      stale = true;
    };
  }, [mediaId, seen]);

  const url = result?.mediaId === mediaId ? result.url : undefined;

  return (
    <span
      ref={ref}
      className={cn(
        "relative flex w-full items-center justify-center overflow-hidden bg-gray-200",
        url !== undefined && "bg-gray-950",
        className,
      )}
    >
      {mediaId === null ? (
        <>
          <RiVideoOffLine aria-hidden size={16} className="text-gray-500" />
          <span className="sr-only">No video</span>
        </>
      ) : url === undefined ? (
        <RiPlayCircleLine aria-hidden size={16} className="text-gray-950" />
      ) : (
        <>
          <video
            // Decoration under the tile's own label: the video itself opens elsewhere.
            aria-hidden
            tabIndex={-1}
            src={url}
            muted
            playsInline
            preload="metadata"
            className="size-full object-cover"
            onError={() => setResult({ mediaId })}
          />
          {/* A dark disc, so the mark stays legible over a bright frame. */}
          <span className="absolute flex size-7 items-center justify-center rounded-full bg-gray-950/60">
            <RiPlayFill aria-hidden size={16} className="text-gray-0" />
          </span>
        </>
      )}
    </span>
  );
}
