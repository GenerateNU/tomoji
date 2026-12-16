import type { ReactNode } from "react";
import { Spinner } from "@/components/spinner";

// Payout mutations return almost at once; the processing state stays up at
// least this long so it reads as a step instead of a flicker.
const MIN_PROCESSING_MS = 1500;

/** Resolves with `work`'s result, but no sooner than the minimum processing time. */
export async function withMinimumProcessing<T>(work: Promise<T>): Promise<T> {
  const [result] = await Promise.all([
    work,
    new Promise((resolve) => setTimeout(resolve, MIN_PROCESSING_MS)),
  ]);
  return result;
}

/**
 * A short centered message filling a modal in place of its form: processing
 * and confirmations share it, so their type sizes match. The bottom padding
 * balances the modal's close-button row above, keeping the text centered.
 */
export function ModalMessage({
  icon,
  title,
  description,
  role,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description: ReactNode;
  role?: "status";
}) {
  return (
    <div role={role} className="flex flex-col items-center gap-2 pt-2 pb-10 text-center">
      {icon && <div className="mb-2">{icon}</div>}
      <p className="text-body-lg font-medium text-gray-950">{title}</p>
      <p className="text-body text-gray-500">{description}</p>
    </div>
  );
}

/** Figma's processing modal body: the spinning logo and a wait message. */
export function ProcessingState({ label }: { label: string }) {
  return (
    <ModalMessage
      icon={<Spinner size={32} label={label} />}
      title="Hang on a moment while we process your request."
      description="This may take a few moments."
    />
  );
}
