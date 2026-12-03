import { describe, expect, it } from "vitest";
import { formatChange } from "@/features/earnings/lib/earnings-range";

describe("formatChange", () => {
  it("signs a rise with + and keeps one decimal", () => {
    expect(formatChange(423.94)).toEqual({ text: "+423.9%", direction: "up" });
  });

  // A true minus sign, not a hyphen, so it reads as negative and lines up with +.
  it("signs a fall with a minus sign", () => {
    expect(formatChange(-47.35)).toEqual({ text: "−47.4%", direction: "down" });
  });

  it("treats no change as up", () => {
    expect(formatChange(0)).toEqual({ text: "+0%", direction: "up" });
  });

  it("groups thousands", () => {
    expect(formatChange(18_138.3)).toEqual({ text: "+18,138.3%", direction: "up" });
  });
});
