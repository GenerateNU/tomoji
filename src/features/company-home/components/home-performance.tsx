import { useId } from "react";
import { MIN_SPARKLINE_POINTS, sparklineDomain } from "../lib/sparkline";
import type { Overview } from "../lib/home";

const WIDTH = 344;
const HEIGHT = 58;
/** The line's highest and lowest y, inside the chart's height. */
const TOP = 1;
const LOW = 53;

/** The observed trajectory of the posts that were already being measured. */
export function HomePerformance({ performance }: { performance: Overview["performance"] }) {
  const titleId = useId();
  const { history, historyExcludedPosts, isPartial } = performance;
  if (performance.views === 0 && history.length === 0) return null;
  if (history.length < MIN_SPARKLINE_POINTS || isPartial) {
    return (
      <p className="text-body-sm text-gray-500">
        {isPartial ? "View totals are partial." : "View history is not available yet."}
      </p>
    );
  }
  const first = history[0].at;
  const last = history.at(-1)!.at;
  const { min, max } = sparklineDomain(history.map((p) => p.views));
  // Edge to edge as in Figma: the peak touches the top, the lowest point sits just above the fill's base.
  const points = history.map((p) => ({
    x: ((p.at - first) / (last - first || 1)) * WIDTH,
    y: TOP + (1 - (p.views - min) / (max - min)) * (LOW - TOP),
  }));
  const line = points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ");
  const end = points.at(-1)!;
  return (
    <div className="mt-2 w-full">
      <div className="relative h-14.5 w-full">
        <svg
          role="img"
          aria-labelledby={titleId}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="size-full overflow-visible"
        >
          <title id={titleId}>Observed post views this week</title>
          <path
            d={`${line} L${end.x},${HEIGHT} L${points[0].x},${HEIGHT} Z`}
            className="fill-blue-primary/10"
          />
          <path
            d={line}
            fill="none"
            className="stroke-blue-primary"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {/* Outside the stretched SVG, so the dot stays round at any card width. */}
        <span
          aria-hidden
          className="absolute size-2.25 -translate-1/2 rounded-full bg-blue-primary"
          style={{ left: `${(end.x / WIDTH) * 100}%`, top: `${(end.y / HEIGHT) * 100}%` }}
        />
      </div>
      {historyExcludedPosts > 0 && (
        <p className="text-body-sm text-gray-500">
          {historyExcludedPosts === 1
            ? "1 post has no earlier reading and is not in the line."
            : `${historyExcludedPosts} posts have no earlier reading and are not in the line.`}
        </p>
      )}
    </div>
  );
}
