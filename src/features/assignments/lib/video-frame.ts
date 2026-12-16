import type { CSSProperties } from "react";

/**
 * What a frame reserves before the file reports its own dimensions. Widescreen
 * because that is what most submissions are; a portrait one re-sizes its frame
 * on `loadedmetadata` rather than sitting letterboxed inside this shape.
 */
export const DEFAULT_VIDEO_RATIO = 16 / 9;

/** The tallest a video is drawn, whatever its shape. Width follows from it. */
const MAX_VIDEO_HEIGHT = 480;

/** The ratio a browser measured, or the default until it has measured one. */
export function videoRatio(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    return DEFAULT_VIDEO_RATIO;
  return width / height;
}

/**
 * Sizes the frame from the ratio rather than the column: a portrait video gets
 * a narrow frame it fills, instead of a wide one it sits letterboxed in.
 */
export function videoFrameStyle(ratio: number = DEFAULT_VIDEO_RATIO): CSSProperties & {
  aspectRatio: string;
  maxWidth: string;
} {
  const safe = Number.isFinite(ratio) && ratio > 0 ? ratio : DEFAULT_VIDEO_RATIO;
  return {
    aspectRatio: String(safe),
    maxWidth: `${Math.round(MAX_VIDEO_HEIGHT * safe)}px`,
  };
}
