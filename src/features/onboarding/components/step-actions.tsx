"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The Back and Continue pair every step after the first one ends with. */
export function StepActions({
  back,
  pending,
  label = "Continue",
  pendingLabel = "Saving…",
  split = false,
  quiet = false,
}: {
  /** Where Back goes, or null on the first step, which hides it. */
  back: string | null;
  pending: boolean;
  /** Replaces "Continue" when the step is the last one. */
  label?: string;
  /** Replaces the label while the step saves. */
  pendingLabel?: string;
  /**
   * Two equal halves across the form, the company flow's layout. On the
   * first step Back stays, disabled, so the pair keeps its shape.
   */
  split?: boolean;
  /** Styles the submit like Back, for a step that is fine to skip as it stands. */
  quiet?: boolean;
}) {
  const router = useRouter();
  const width = split ? "flex-1" : "min-w-30";
  return (
    <div className={cn("flex gap-3", split ? "w-full" : "flex-wrap")}>
      {(back !== null || split) && (
        <Button
          type="button"
          variant="secondary-subtle"
          className={width}
          disabled={pending || back === null}
          onClick={() => {
            if (back !== null) router.push(back);
          }}
        >
          Back
        </Button>
      )}
      <Button
        type="submit"
        variant={quiet ? "secondary-subtle" : undefined}
        className={width}
        disabled={pending}
        aria-busy={pending}
      >
        {pending ? pendingLabel : label}
      </Button>
    </div>
  );
}
