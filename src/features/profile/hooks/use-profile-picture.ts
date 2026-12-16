"use client";

import { useAction } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { usePrivateImage } from "@/hooks/use-private-image";

const FAILURE_MESSAGES = {
  fallback: "We couldn't load your picture. Try again or choose another one.",
  upstream_failure: "We couldn't load your picture. Try again.",
  invalid_state: "We couldn't load your picture. Try again or choose another one.",
};

/**
 * Private images arrive as bytes; each blob URL belongs to this mounted reader.
 * With `shared`, one blob URL per picture is kept for the life of the page, so
 * remounting the avatar after navigation shows it without a refetch.
 */
export function useProfilePicture(
  mediaId?: Id<"mediaUploads">,
  { shared = false }: { shared?: boolean } = {},
) {
  const getPicture = useAction(api.media.getProfilePicture);
  return usePrivateImage(mediaId, getPicture, { shared, messages: FAILURE_MESSAGES });
}
