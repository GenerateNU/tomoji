import { createMediaUpload, type UploadActions } from "@/lib/media-upload";
import type { CompanyMediaKind } from "./media-kinds";

export const companyImageTypes = ["image/jpeg", "image/png", "image/webp"];

const MAX_BYTES = 2 * 1024 * 1024;

export function validateCompanyImage(file: Pick<File, "type" | "size">): string | null {
  if (!companyImageTypes.includes(file.type)) return "Choose a JPEG, PNG, or WebP image.";
  if (file.size === 0) return "This file is empty. Choose another image.";
  if (file.size > MAX_BYTES) return "Choose an image smaller than 2 MB.";
  return null;
}

/**
 * Uploads a company picture or banner. Completing the upload is what attaches
 * it to the company, so there is no separate save.
 */
export function createCompanyImageUpload(
  file: File,
  kind: CompanyMediaKind,
  actions: UploadActions,
  post: typeof fetch = fetch,
) {
  const upload = createMediaUpload(file, { kind, timeoutMs: 60_000 }, actions, post);
  return {
    async save(onPhase?: (phase: "uploading" | "saving") => void, signal?: AbortSignal) {
      const invalid = validateCompanyImage(file);
      if (invalid) throw new Error(invalid);
      return await upload.save(onPhase, signal);
    },
  };
}
