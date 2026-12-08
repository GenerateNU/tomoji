import { useId, type ReactNode } from "react";
import { fieldBox } from "@/lib/styles";
import { cn } from "@/lib/utils";

type ReadOnlyFieldProps = {
  /** Gray label above the box, matching TextField's. */
  label: string;
  /** The value shown in the box. */
  children: ReactNode;
  /** A note under the box, e.g. why the value can't be changed. */
  helper?: string;
  /** Styles the whole field. */
  className?: string;
};

/**
 * A labelled value that looks like a TextField but can't be edited. It renders
 * plain text instead of a read-only input, so clicking it never shows a caret
 * and it never takes focus. Screen readers get it as a group named by the label.
 */
export function ReadOnlyField({ label, children, helper, className }: ReadOnlyFieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const helperId = `${id}-helper`;

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      aria-describedby={helper ? helperId : undefined}
      className={cn("flex flex-col gap-2", className)}
    >
      <span id={labelId} className="text-body-sm font-medium text-gray-500">
        {label}
      </span>
      <div
        className={cn(
          fieldBox,
          "border-gray-300 bg-gray-50 p-3 text-body font-normal break-words text-gray-700",
        )}
      >
        {children}
      </div>
      {helper && (
        <p id={helperId} className="text-body-sm font-normal text-gray-500">
          {helper}
        </p>
      )}
    </div>
  );
}
