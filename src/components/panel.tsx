import { useId, type ComponentProps, type ReactNode } from "react";
import { Tag } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

type PanelProps = Omit<ComponentProps<"section">, "title"> & {
  /** Shown as the panel's heading and used as its accessible name. */
  title?: ReactNode;
  /** A small count tag beside the title, e.g. unread notifications. Hidden when undefined. */
  count?: ReactNode;
  /** What the count is, read after it by screen readers: "2 unread". */
  countLabel?: string;
  /** Muted line under the title. */
  description?: ReactNode;
  /** Controls at the header's right, such as previous/next buttons. */
  actions?: ReactNode;
};

/**
 * The white rounded card that groups one dashboard section. With a title it
 * renders the design's header: title, optional count tag, a description under
 * it, and actions on the right. Without one it is just the container, for
 * sections that lay out their own heading.
 */
export function Panel({
  title,
  count,
  countLabel,
  description,
  actions,
  className,
  children,
  ...props
}: PanelProps) {
  const headingId = useId();
  return (
    <section
      data-slot="panel"
      aria-labelledby={title === undefined ? undefined : headingId}
      // Figma "Section": radius 8, padding 24, gap 16, white, drop shadow 0 0 40 at 5%.
      // Softer than the shared `shadow-card` token, which other cards still use.
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-lg bg-gray-0 p-6 shadow-[0_0_40px_0_rgb(0_0_0/0.05)]",
        className,
      )}
      {...props}
    >
      {title !== undefined && (
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-2">
              {/* Figma: 16px medium, gray-950; the description is 14px regular, gray-500. */}
              <h2 id={headingId} className="text-body font-medium text-gray-950">
                {title}
              </h2>
              {count !== undefined && (
                <Tag>
                  {count}
                  {countLabel && <span className="sr-only"> {countLabel}</span>}
                </Tag>
              )}
            </div>
            {description !== undefined && (
              <p className="text-body-sm text-gray-500">{description}</p>
            )}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * A panel's loading placeholder: three skeletons, announced to screen readers
 * as `label` and marked busy. `className` lays them out (a column by default);
 * `itemClassName` sizes each one.
 */
export function PanelLoading({
  label,
  className = "flex flex-col gap-2",
  itemClassName,
}: {
  label: string;
  className?: string;
  itemClassName: string;
}) {
  return (
    <div aria-busy className={className}>
      <span role="status" className="sr-only">
        {label}
      </span>
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className={itemClassName} />
      ))}
    </div>
  );
}
