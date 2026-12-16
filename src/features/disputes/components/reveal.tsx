import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Animates its child's height open and shut, so a form grows smoothly when a
 * field appears. Collapsed, it cancels the form's gap and is inert, so it takes
 * no space and can't be focused.
 */
export function Reveal({
  show,
  children,
  gapClassName = "-mb-5",
}: {
  show: boolean;
  children: ReactNode;
  /** A negative bottom margin equal to the form's gap. */
  gapClassName?: string;
}) {
  return (
    <div
      inert={!show}
      className={cn(
        "grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out motion-reduce:transition-none",
        show ? "grid-rows-[1fr] opacity-100" : cn("grid-rows-[0fr] opacity-0", gapClassName),
      )}
    >
      {/* Padded so the field's focus ring isn't clipped. */}
      <div className="-m-1 min-h-0 overflow-hidden p-1">{children}</div>
    </div>
  );
}
