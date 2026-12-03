"use client";

import { useState, type SubmitEvent } from "react";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import { SelectField } from "@/components/select-field";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { MAX_INVITES, parseInviteEmails } from "../lib/parse-invite-emails";
import { settingsError } from "../lib/settings-errors";

export type InviteResults = FunctionReturnType<typeof api.invites.inviteTeammates>;

const ROLE_OPTIONS = [
  { value: "member", label: "Member" },
  { value: "admin", label: "Admin" },
];

/** Invites up to 20 teammates at once, all with the same role. */
export function InviteBar({ onSent }: { onSent: (results: InviteResults) => void }) {
  const invite = useAction(api.invites.inviteTeammates);
  const [text, setText] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Address problems wait for Invite or Enter, so they don't flash mid-typing.
  // Editing the text hides them again until the next attempt.
  const [attempted, setAttempted] = useState(false);
  const parsed = parseInviteEmails(text);
  const problem = !attempted
    ? undefined
    : parsed.tooMany
      ? `Invite up to ${MAX_INVITES} people at a time.`
      : parsed.invalid.length > 0
        ? `Check ${parsed.invalid.length === 1 ? "this address" : "these addresses"}: ${parsed.invalid.join(", ")}`
        : undefined;

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setAttempted(true);
    if (!parsed.valid) return;
    setPending(true);
    setError(null);
    try {
      const results = await invite({ emails: parsed.emails, role });
      // Keep what did not go out so it can be fixed and sent again. Addresses
      // that already belong to an account are dropped; a pending invite stays,
      // since it can be revoked and sent again.
      setText(
        results
          .filter(
            (entry) =>
              entry.result !== "sent" &&
              entry.result !== "already_in_company" &&
              entry.result !== "already_registered",
          )
          .map((entry) => entry.email)
          .join(", "),
      );
      setAttempted(false);
      onSent(results);
    } catch (failure) {
      setError(
        settingsError(failure, "We couldn't confirm the result. Check pending invitations."),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void send(event)}
      aria-label="Invite teammates"
      className="flex flex-col gap-2"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <TextField
          label="Invite by email"
          type="text"
          inputMode="email"
          autoComplete="off"
          placeholder="name@company.com, another@company.com"
          className="min-w-0 flex-1"
          value={text}
          disabled={pending}
          error={problem ?? error ?? undefined}
          helper={`Separate addresses with commas. Up to ${MAX_INVITES} at a time.`}
          onChange={(event) => {
            setText(event.target.value);
            setAttempted(false);
            setError(null);
          }}
        />
        <SelectField
          label="Role"
          options={ROLE_OPTIONS}
          value={role}
          disabled={pending}
          onValueChange={(next) => setRole(next === "admin" ? "admin" : "member")}
          className="sm:w-36"
        />
        <Button
          type="submit"
          // Enabled once anything is typed, so pressing it can explain what's wrong.
          disabled={parsed.emails.length === 0 || pending}
          aria-busy={pending}
          className="sm:mt-6.5"
        >
          {pending ? "Inviting…" : "Invite"}
        </Button>
      </div>
    </form>
  );
}
