import { RiTwitterXLine } from "@remixicon/react";
import { iconProps } from "@/lib/icons";
import { freshnessLabel } from "./data";

export function AnalyticsFreshness({
  updatedAt,
  postCount,
  trackingStopped,
  trackingEndsAt,
  now,
}: {
  updatedAt: number | null;
  postCount: number;
  trackingStopped: boolean;
  trackingEndsAt: number | null;
  now: number;
}) {
  const stopped = trackingStopped || (trackingEndsAt !== null && trackingEndsAt <= now);
  const label =
    updatedAt === null && postCount > 0
      ? "Update time unavailable"
      : freshnessLabel(updatedAt, now, stopped);

  return (
    <p className="inline-flex min-h-6 flex-wrap items-center gap-1.5 text-body leading-[normal] text-gray-500">
      {updatedAt === null ? (
        label
      ) : (
        <time dateTime={new Date(updatedAt).toISOString()}>{label}</time>
      )}
      {updatedAt !== null && (
        <>
          <span>{" from "}</span>
          <RiTwitterXLine {...iconProps} size={14} className="text-gray-950" />
          <span className="sr-only">X</span>
        </>
      )}
    </p>
  );
}
