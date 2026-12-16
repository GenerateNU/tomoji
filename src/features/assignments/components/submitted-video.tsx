"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { VideoPreview, VideoSkeleton } from "./video-preview";

type Result = { mediaId: Id<"mediaUploads">; attempt: number; url?: string };

/**
 * A private video, fetched as soon as it is on screen. The URL is short-lived,
 * so a retry asks for a fresh one rather than replaying the stale one.
 */
export function SubmittedVideo({ mediaId }: { mediaId: Id<"mediaUploads"> }) {
  const getVideoUrl = useAction(api.media.getVideoUrl);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>();
  const [failedUrl, setFailedUrl] = useState<string>();

  // Held in a ref so only the media or a retry starts a new request, never a
  // re-render that happened to hand back a different function.
  const request = useRef(getVideoUrl);
  useEffect(() => {
    request.current = getVideoUrl;
  });

  useEffect(() => {
    let stale = false;
    void request.current({ mediaId }).then(
      ({ url }) => {
        if (!stale) setResult({ mediaId, attempt, url });
      },
      () => {
        if (!stale) setResult({ mediaId, attempt });
      },
    );
    return () => {
      stale = true;
    };
  }, [mediaId, attempt]);

  // Anything from an earlier media or retry is not this render's answer.
  const current = result?.mediaId === mediaId && result.attempt === attempt ? result : undefined;
  if (current === undefined) return <VideoSkeleton loading />;
  if (current.url !== undefined && current.url !== failedUrl)
    return (
      <VideoPreview
        key={current.url}
        label="Submitted video"
        url={current.url}
        onError={() => setFailedUrl(current.url)}
      />
    );
  return (
    <div className="space-y-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          setFailedUrl(undefined);
          setAttempt((value) => value + 1);
        }}
      >
        Retry video
      </Button>
      <p role="alert" className="text-body-sm text-gray-700">
        Couldn’t load this video. Try again.
      </p>
    </div>
  );
}
