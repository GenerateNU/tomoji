"use client";

import { useState } from "react";
import { videoFrameStyle, videoRatio } from "@/features/assignments/lib/video-frame";
import { cn } from "@/lib/utils";

/** Reserves space for a video in the post preview. */
export function VideoSkeleton({ loading = false, ratio }: { loading?: boolean; ratio?: number }) {
  return (
    <div
      className="mx-auto w-full rounded-lg bg-gray-50"
      style={videoFrameStyle(ratio)}
      role={loading ? "status" : undefined}
      aria-label={loading ? "Loading video" : undefined}
      aria-hidden={loading ? undefined : true}
    />
  );
}

/** Shows the placeholder until the video can display a frame. */
export function VideoPreview({
  url,
  label,
  onError,
}: {
  url: string;
  label: string;
  onError?: () => void;
}) {
  const [ratio, setRatio] = useState<number>();
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed)
    return (
      <p className="text-body-sm text-gray-700" role="status">
        Couldn’t preview this video.
      </p>
    );

  return (
    <div
      className="relative mx-auto w-full overflow-hidden rounded-lg bg-gray-50"
      style={videoFrameStyle(ratio)}
    >
      {!ready && <div aria-label="Loading video" role="status" className="absolute inset-0" />}
      <video
        aria-label={label}
        src={url}
        controls={ready}
        // Enough for the first frame and the controls. Every video on a page
        // now loads itself, and a draft history of them would otherwise pull
        // down every file in full before anyone pressed play.
        preload="metadata"
        playsInline
        className={cn("size-full object-contain", !ready && "invisible")}
        // The frame follows the file's own shape, so a portrait video is drawn
        // portrait rather than letterboxed into a widescreen box.
        onLoadedMetadata={({ currentTarget: video }) =>
          setRatio(videoRatio(video.videoWidth, video.videoHeight))
        }
        onLoadedData={() => setReady(true)}
        onCanPlay={() => setReady(true)}
        onSuspend={({ currentTarget: video }) => {
          // Browsers that stop at metadata still need to expose the play button.
          if (video.readyState >= video.HAVE_METADATA) setReady(true);
        }}
        onError={() => {
          if (onError) onError();
          else setFailed(true);
        }}
      />
    </div>
  );
}
