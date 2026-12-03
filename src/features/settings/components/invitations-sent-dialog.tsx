"use client";

import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import type { InviteResults } from "./invite-bar";

const PROBLEM_COPY = {
  invite_already_pending: "already has a pending invitation",
  already_in_company: "is already in this workspace",
  already_registered: "already has an account as a creator or with another company",
  invalid_email: "is not a valid email address",
  failed: "could not be invited. Try again",
} as const;

/** What happened to each address, once an invite batch finishes. */
export function InvitationsSentDialog({
  results,
  companyName,
  onClose,
}: {
  results: InviteResults | null;
  companyName: string;
  onClose: () => void;
}) {
  const sent = results?.filter((entry) => entry.result === "sent").length ?? 0;
  const problems = results?.filter((entry) => entry.result !== "sent") ?? [];
  return (
    <Modal
      open={results !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={sent > 0 ? "Invitations sent" : "No invitations sent"}
      className="sm:max-w-md"
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="flex flex-col gap-4">
        {sent > 0 ? (
          <>
            <p className="text-body text-gray-950">
              {sent === 1 ? "1 person has" : `${sent} people have`} been invited to {companyName}.
            </p>
            <p className="text-body-sm text-gray-500">
              They stay pending in the list until they accept.
            </p>
          </>
        ) : null}
        {problems.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-body-sm font-medium text-gray-950">Not invited</p>
            <ul className="flex flex-col gap-1 text-body-sm text-red-700">
              {problems.map((entry) => (
                <li key={entry.email} className="break-words">
                  {entry.email} {entry.result === "sent" ? "" : PROBLEM_COPY[entry.result]}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
