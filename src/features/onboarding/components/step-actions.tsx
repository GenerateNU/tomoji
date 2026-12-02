"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

/** The Back and Continue pair every step after the first one ends with. */
export function StepActions({
  back,
  pending,
  label = "Continue",
  pendingLabel = "Saving…",
}: {
  /** Where Back goes, or null on the first step, which hides it. */
  back: string | null;
  pending: boolean;
  /** Replaces "Continue" when the step is the last one. */
  label?: string;
  /** Replaces the label while the step saves. */
  pendingLabel?: string;
}) {
  const router = useRouter();
  return (
    <div className="flex flex-wrap gap-3">
      {back !== null && (
        <Button
          type="button"
          variant="secondary-subtle"
          className="min-w-30"
          disabled={pending}
          onClick={() => router.push(back)}
        >
          Back
        </Button>
      )}
      <Button type="submit" className="min-w-30" disabled={pending} aria-busy={pending}>
        {pending ? pendingLabel : label}
      </Button>
    </div>
  );
}
