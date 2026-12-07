"use client";

import {
  RiAttachment2,
  RiCloseLine,
  RiExpandDiagonalLine,
  RiFileTextLine,
  RiUpload2Line,
} from "@remixicon/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { iconProps } from "@/lib/icons";
import { fieldBox, fieldBoxState, focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { EvidenceGallery, type GalleryImage } from "./evidence-gallery";

// Mirrors the backend's `dispute-evidence` rules in convex/lib/s3.ts and
// MAX_DISPUTE_EVIDENCE.
export const EVIDENCE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
export const MAX_EVIDENCE_FILES = 10;

/** The files to add, or why they can't be. */
export function checkEvidence(current: File[], added: File[]): File[] | string {
  if (added.some((file) => !EVIDENCE_TYPES.includes(file.type))) {
    return "Upload images (JPEG, PNG or WebP) or PDFs.";
  }
  if (added.some((file) => file.size === 0 || file.size > MAX_EVIDENCE_BYTES)) {
    return "Each file must be 10 MB or smaller.";
  }
  if (current.length + added.length > MAX_EVIDENCE_FILES) {
    return `Attach up to ${MAX_EVIDENCE_FILES} files.`;
  }
  return [...current, ...added];
}

export function EvidenceField({
  files,
  onFilesChange,
  onReject,
  error,
  disabled,
  appearance = "field",
  required = true,
  onViewerChange,
}: {
  files: File[];
  onFilesChange: (files: File[]) => void;
  onReject: (message: string) => void;
  error?: string;
  disabled?: boolean;
  /**
   * How the empty state asks for files: a field box ("Upload evidence"), or a
   * gray "Upload files" button with a paperclip and a red required mark, as in
   * the Pay out page's Open a dispute? design.
   */
  appearance?: "field" | "button";
  /** Shows the required mark. Evidence is optional in the backend; forms choose. */
  required?: boolean;
  /** Told when the full-screen viewer opens or closes, so the modal can step aside. */
  onViewerChange?: (open: boolean) => void;
}) {
  const labelId = useId();
  const urls = useObjectUrls(files);
  const [viewing, setViewingIndex] = useState<number | null>(null);
  const setViewing = (index: number | null) => {
    setViewingIndex(index);
    onViewerChange?.(index !== null);
  };
  const images: (GalleryImage & { file: File })[] = files.flatMap((file) => {
    const url = urls.get(file);
    if (!url) return [];
    const kind = file.type.startsWith("image/") ? ("image" as const) : ("pdf" as const);
    return [{ file, url, label: file.name, kind }];
  });
  const messageId = useId();
  const input = useRef<HTMLInputElement>(null);

  function add(list: FileList | null) {
    if (!list || list.length === 0) return;
    const result = checkEvidence(files, [...list]);
    if (typeof result === "string") onReject(result);
    else onFilesChange(result);
  }

  return (
    <div className="group flex flex-col gap-2">
      <span id={labelId} className="flex gap-0.5 text-body-sm font-medium text-gray-500">
        Evidence
        {required && (
          <span aria-hidden className={appearance === "button" ? "text-red-600" : "text-gray-500"}>
            *
          </span>
        )}
      </span>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={EVIDENCE_TYPES.join(",")}
        onChange={(event) => {
          add(event.target.files);
          // Lets the same file be picked again after it's removed.
          event.target.value = "";
        }}
      />
      {appearance === "button" ? (
        <div className="flex flex-col gap-3">
          {files.length > 0 && (
            <ul aria-labelledby={labelId} className="flex flex-wrap gap-2.5">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`}>
                  <EvidencePreview
                    file={file}
                    url={urls.get(file)}
                    onOpen={() => setViewing(images.findIndex((image) => image.file === file))}
                    onRemove={
                      disabled
                        ? undefined
                        : () => onFilesChange(files.filter((_, i) => i !== index))
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          <EvidenceGallery images={images} index={viewing} onIndexChange={setViewing} />
          {files.length < MAX_EVIDENCE_FILES && (
            <Button
              type="button"
              variant="secondary-subtle"
              className="self-start"
              disabled={disabled}
              aria-describedby={messageId}
              onClick={() => input.current?.click()}
            >
              <RiAttachment2 {...iconProps} />
              Upload files
            </Button>
          )}
        </div>
      ) : files.length === 0 ? (
        <button
          type="button"
          disabled={disabled}
          aria-labelledby={labelId}
          aria-describedby={error ? messageId : undefined}
          onClick={() => input.current?.click()}
          className={cn(
            fieldBox,
            fieldBoxState(!!error),
            "cursor-pointer items-center gap-2 p-3 text-left disabled:cursor-not-allowed",
            focusRing,
          )}
        >
          <span className="flex-1 text-body font-normal text-gray-400">Upload evidence</span>
          <RiUpload2Line {...iconProps} className="shrink-0 text-gray-500" />
        </button>
      ) : (
        <div
          role="group"
          aria-labelledby={labelId}
          className={cn(fieldBox, fieldBoxState(!!error), "flex-wrap items-center gap-1.5 p-2")}
        >
          {files.map((file, index) => (
            <Tag
              key={`${file.name}-${index}`}
              size="md"
              removeLabel={`Remove ${file.name}`}
              onRemove={
                disabled ? undefined : () => onFilesChange(files.filter((_, i) => i !== index))
              }
              className="max-w-full"
            >
              <span className="truncate">{file.name}</span>
            </Tag>
          ))}
          {files.length < MAX_EVIDENCE_FILES && (
            <Button
              type="button"
              size="sm"
              variant="secondary-ghost"
              disabled={disabled}
              onClick={() => input.current?.click()}
            >
              <RiUpload2Line {...iconProps} />
              Add files
            </Button>
          )}
        </div>
      )}
      <p
        id={messageId}
        className={cn("text-body-sm font-normal", error ? "text-red-600" : "text-gray-500")}
      >
        {error ?? "Images or PDFs, up to 10 MB each."}
      </p>
    </div>
  );
}

/** A preview URL for each chosen file, revoked when it's removed or the field goes away. */
function useObjectUrls(files: File[]): Map<File, string> {
  const urls = useMemo(
    () => new Map(files.map((file) => [file, URL.createObjectURL(file)] as const)),
    [files],
  );
  useEffect(() => () => urls.forEach((url) => URL.revokeObjectURL(url)), [urls]);
  return urls;
}

/**
 * A chosen file before it's uploaded, in the same tile as the dispute modal's
 * evidence: the image itself, which opens the gallery (an expand icon shows on
 * hover), or a file icon and name for a PDF, with a remove button in the corner.
 */
function EvidencePreview({
  file,
  url,
  onOpen,
  onRemove,
}: {
  file: File;
  url: string | undefined;
  onOpen: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="relative flex size-25 overflow-hidden rounded-lg bg-gray-100">
      {url && file.type.startsWith("image/") ? (
        <button
          type="button"
          aria-label={`Expand ${file.name}`}
          onClick={onOpen}
          className={cn("group size-full cursor-pointer", focusRing)}
        >
          {/* A local blob preview; next/image can't optimize it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={file.name} className="size-full object-cover" />
          <span
            aria-hidden
            className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-md bg-gray-0 text-gray-950 opacity-0 shadow-overlay transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            <RiExpandDiagonalLine size={14} aria-hidden />
          </span>
        </button>
      ) : (
        // PDFs open in the same viewer, from a file-icon tile.
        <button
          type="button"
          aria-label={`Open ${file.name}`}
          onClick={onOpen}
          className={cn(
            "m-auto flex size-full cursor-pointer flex-col items-center justify-center gap-1 px-2",
            focusRing,
          )}
        >
          <RiFileTextLine size={32} aria-hidden className="text-gray-500" />
          <span className="w-full truncate text-center text-body-xs text-gray-500">
            {file.name}
          </span>
        </button>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${file.name}`}
          onClick={onRemove}
          className={cn(
            "absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-gray-950/60 text-gray-0 hover:bg-gray-950/80",
            focusRing,
          )}
        >
          <RiCloseLine size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}
