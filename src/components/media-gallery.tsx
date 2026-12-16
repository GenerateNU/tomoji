"use client";

import { Dialog } from "@base-ui/react/dialog";
import { RiArrowLeftSLine, RiArrowRightSLine, RiCloseLine } from "@remixicon/react";
import type { ReactNode } from "react";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";

/** One file the viewer can show: an image, or a PDF in a frame. */
export type GalleryFile = { url: string; label: string; kind: "image" | "pdf" };

// The design's controls: small dark squares with white icons over the dimmed page.
const control =
  "flex size-9 cursor-pointer items-center justify-center rounded-md bg-gray-950/85 text-gray-0 transition-colors hover:bg-gray-950";

/**
 * Private files full screen, one at a time, over the dimmed page (images fit
 * the height; PDFs show in the browser's viewer in a frame): arrows at the
 * edges (and the arrow keys) step through the rest, a counter shows where you
 * are, and × or Escape closes. Shared by a dispute's evidence, the files
 * chosen before opening one, and a brief's examples. Closed when `index` is
 * null.
 */
export function MediaGallery({
  images,
  index,
  onIndexChange,
}: {
  images: GalleryFile[];
  index: number | null;
  onIndexChange: (index: number | null) => void;
}) {
  const current = index === null ? undefined : images[index];
  const many = images.length > 1;
  const step = (by: number) => {
    if (index === null) return;
    onIndexChange((index + by + images.length) % images.length);
  };

  return (
    <Dialog.Root open={current !== undefined} onOpenChange={(open) => !open && onIndexChange(null)}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-gray-950/40" />
        <Dialog.Popup
          className="fixed inset-0 z-50 flex items-center justify-center px-16 py-20 outline-none"
          onKeyDown={(event) => {
            if (!many) return;
            if (event.key === "ArrowLeft") step(-1);
            if (event.key === "ArrowRight") step(1);
          }}
          // Clicking the dimmed area around the image closes it, like the backdrop.
          onClick={(event) => {
            if (event.target === event.currentTarget) onIndexChange(null);
          }}
        >
          {current && (
            <>
              <Dialog.Title className="sr-only">
                {many ? `${current.label}, ${index! + 1} of ${images.length}` : current.label}
              </Dialog.Title>
              {current.kind === "pdf" ? (
                <iframe
                  key={current.url}
                  src={current.url}
                  title={current.label}
                  className="h-full w-full max-w-5xl rounded-xl bg-gray-0"
                />
              ) : (
                // A blob URL; next/image can't optimize it.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={current.url}
                  alt={current.label}
                  className="h-full w-auto max-w-full rounded-xl object-contain"
                />
              )}
              <Dialog.Close
                aria-label="Close"
                className={cn(control, "absolute top-4 right-4", focusRing)}
              >
                <RiCloseLine size={18} aria-hidden />
              </Dialog.Close>
              {many && (
                <>
                  <GalleryButton label="Previous file" className="left-4" onClick={() => step(-1)}>
                    <RiArrowLeftSLine size={20} aria-hidden />
                  </GalleryButton>
                  <GalleryButton label="Next file" className="right-4" onClick={() => step(1)}>
                    <RiArrowRightSLine size={20} aria-hidden />
                  </GalleryButton>
                </>
              )}
              {/* Shown for a single file too, so the viewer always looks the same. */}
              <span
                aria-hidden
                className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-gray-950/85 px-3 py-1 text-body-sm font-medium text-gray-0 tabular-nums"
              >
                {index! + 1} / {images.length}
              </span>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function GalleryButton({
  label,
  className,
  onClick,
  children,
}: {
  label: string;
  className: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(control, "absolute top-1/2 -translate-y-1/2", className, focusRing)}
    >
      {children}
    </button>
  );
}
