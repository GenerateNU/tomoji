import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Full-width submit that disables itself while the form is busy.
 *
 * `blocked` is not the same as disabled. The form has something to say about
 * why it cannot be sent, so the button stays focusable and clickable and the
 * submit handler sends the user to the field at fault. A truly disabled
 * control would just swallow the press and explain nothing.
 */
export function SubmitButton({
  busy,
  blocked = false,
  children,
}: {
  busy: boolean;
  blocked?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type="submit"
      className={cn("w-full", blocked && "cursor-not-allowed opacity-40")}
      disabled={busy}
      aria-busy={busy}
      aria-disabled={blocked || undefined}
    >
      {busy && <LoaderCircle aria-hidden className="animate-spin" />}
      {children}
    </Button>
  );
}
