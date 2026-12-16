import type { ComponentProps, ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type StatTileProps = ComponentProps<"div"> & {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  /**
   * Change versus the last period, e.g. { text: "+12%", direction: "up" }. Direction is
   * announced to screen readers; tone is the badge colour and defaults to blue for up and
   * red for down. Set tone when the direction is not the verdict (approval time down is good).
   */
  trend?: { text: string; direction: "up" | "down"; tone?: "primary" | "destructive" };
  /** Vertical stacks the value under the label, for dashboard grids. */
  layout?: "horizontal" | "vertical";
};

/** Figma "Stat Tile": a single metric, with an optional trend tag. */
export function StatTile({
  label,
  value,
  icon,
  trend,
  layout = "vertical",
  className,
  ...props
}: StatTileProps) {
  const tag = trend && (
    <Badge tone={trend.tone ?? (trend.direction === "up" ? "primary" : "destructive")}>
      <span className="sr-only">{trend.direction === "up" ? "Up" : "Down"} </span>
      {trend.text}
    </Badge>
  );
  return (
    <div
      data-slot="stat-tile"
      data-layout={layout}
      className={cn(
        "flex min-w-0 rounded bg-gray-0 px-5 py-4 shadow-tile data-[layout=horizontal]:items-center data-[layout=horizontal]:justify-between data-[layout=horizontal]:gap-4 data-[layout=vertical]:flex-col data-[layout=vertical]:gap-2",
        className,
      )}
      {...props}
    >
      <p className="flex items-center gap-1.5 text-body font-normal text-gray-500 [&>svg]:size-4 [&>svg]:shrink-0">
        {icon}
        {label}
      </p>
      {/* A div, not a p: `value` takes any node, and a loading placeholder is a
          block element, which a paragraph cannot legally contain. It wraps so
          that in a narrow tile the tag goes under the value rather than past
          the edge. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {layout === "horizontal" && tag}
        <span className="text-heading-md text-gray-950">{value}</span>
        {layout === "vertical" && tag}
      </div>
    </div>
  );
}
