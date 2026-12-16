"use client";

import { useState } from "react";
import { useAction } from "convex/react";
import { api } from "@convex/_generated/api";
import type { CompanyMember } from "@convex/models/companyUsers";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { SelectField } from "@/components/select-field";
import { Button } from "@/components/ui/button";
import { errorCode } from "@/lib/errors";
import { memberName } from "@/features/team/lib/member-name";
import { settingsError } from "../lib/settings-errors";

const ROLE_OPTIONS = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
];

/** Changes one teammate's role. Mount it with a `key` so each person starts fresh. */
export function ChangeRoleDialog({
  member,
  onClose,
}: {
  member: CompanyMember | null;
  onClose: () => void;
}) {
  const update = useAction(api.companyUsers.update);
  const [draft, setDraft] = useState<"admin" | "member" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const role = draft ?? member?.role ?? "member";
  const [gone, setGone] = useState(false);
  const changed = member !== null && role !== member.role;

  async function save() {
    if (member === null || !changed) return;
    setPending(true);
    setError(null);
    try {
      await update({ membershipId: member.membershipId, role });
      toast.success(`${memberName(member)} is now ${role === "admin" ? "an admin" : "a member"}.`);
      onClose();
    } catch (failure) {
      setGone(errorCode(failure) === "not_found");
      setError(
        settingsError(failure, "We couldn't change the role. Try again.", {
          not_found: "This person isn't on your team anymore.",
        }),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open={member !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title="Change member role"
      className="sm:max-w-md"
      footer={
        <>
          <Button variant="secondary-subtle" onClick={onClose} disabled={pending}>
            {gone ? "Close" : "Cancel"}
          </Button>
          {gone ? null : (
            <Button onClick={() => void save()} disabled={!changed || pending}>
              {pending ? "Saving…" : "Save role"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {member && !gone ? (
          <>
            <p className="text-body-sm text-gray-500">
              {memberName(member)} · {member.email}
            </p>
            <SelectField
              label="Role"
              options={ROLE_OPTIONS}
              value={role}
              disabled={pending}
              helper="Admins can edit the company profile and manage the team. Members can view them."
              onValueChange={(next) => setDraft(next === "admin" ? "admin" : "member")}
            />
          </>
        ) : null}
        {error ? (
          <p role="alert" className="text-body-sm text-red-600">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
