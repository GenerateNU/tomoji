import { describe, expect, test } from "vitest";
import {
  DEFAULT_VIDEO_RATIO,
  videoFrameStyle,
  videoRatio,
} from "@/features/assignments/lib/video-frame";

describe("videoRatio", () => {
  test("reads the ratio off a loaded video", () => {
    expect(videoRatio(720, 1280)).toBeCloseTo(0.5625);
    expect(videoRatio(1920, 1080)).toBeCloseTo(1.7778);
  });

  test("falls back while the dimensions are still unknown", () => {
    expect(videoRatio(0, 0)).toBe(DEFAULT_VIDEO_RATIO);
    expect(videoRatio(720, 0)).toBe(DEFAULT_VIDEO_RATIO);
    expect(videoRatio(Number.NaN, 1280)).toBe(DEFAULT_VIDEO_RATIO);
  });

  test("ignores dimensions a browser could not have measured", () => {
    expect(videoRatio(-720, 1280)).toBe(DEFAULT_VIDEO_RATIO);
    expect(videoRatio(720, Number.POSITIVE_INFINITY)).toBe(DEFAULT_VIDEO_RATIO);
  });
});

describe("videoFrameStyle", () => {
  test("reserves a widescreen frame before the ratio is known", () => {
    expect(videoFrameStyle()).toEqual(videoFrameStyle(DEFAULT_VIDEO_RATIO));
    expect(videoFrameStyle().maxWidth).toBe("853px");
  });

  test("keeps a portrait video narrow rather than filling the column", () => {
    expect(videoFrameStyle(videoRatio(720, 1280))).toEqual({
      aspectRatio: "0.5625",
      maxWidth: "270px",
    });
  });

  test("lets a landscape video run wide", () => {
    expect(videoFrameStyle(videoRatio(1920, 1080)).maxWidth).toBe("853px");
  });

  test("caps every shape at the same height", () => {
    for (const [width, height] of [
      [720, 1280],
      [1080, 1080],
      [1920, 1080],
    ]) {
      const ratio = videoRatio(width, height);
      const maxWidth = Number.parseInt(videoFrameStyle(ratio).maxWidth, 10);
      expect(maxWidth / ratio).toBeCloseTo(480, 0);
    }
  });
});
