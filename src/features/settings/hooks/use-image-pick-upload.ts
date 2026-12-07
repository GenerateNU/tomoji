"use client";

import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@convex/_generated/api";
import { validateCompanyImage } from "@/features/onboarding/company/company-media";
import type { CompanyMediaKind } from "@/features/onboarding/company/media-kinds";
import { createMediaUpload } from "@/lib/media-upload";

/**
 * Picks an image, previews it, and uploads it straight away. Completing the
 * upload is what attaches it, so there is no separate save. The preview stays
 * until the saved image has loaded in its place.
 */
export function useImagePickUpload(kind: "profile-picture" | CompanyMediaKind) {
  const requestUpload = useAction(api.media.requestUpload);
  const completeUpload = useAction(api.media.completeUpload);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string>();
  const latest = useRef(0);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  async function pick(file: File): Promise<boolean> {
    const invalid = validateCompanyImage(file);
    setError(invalid ?? undefined);
    if (invalid) return false;
    const attempt = ++latest.current;
    setPreviewUrl(URL.createObjectURL(file));
    setUploading(true);
    try {
      await createMediaUpload(
        file,
        { kind, timeoutMs: 60_000 },
        { requestUpload, completeUpload },
      ).save();
      return true;
    } catch {
      if (latest.current === attempt) {
        setPreviewUrl(undefined);
        setError("We couldn't upload that image. Try again.");
      }
      return false;
    } finally {
      if (latest.current === attempt) setUploading(false);
    }
  }

  return { previewUrl, uploading, error, pick };
}
