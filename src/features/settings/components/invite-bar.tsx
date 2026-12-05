"use client";

import { useId, useState, type SubmitEvent } from "react";
import { useAction } from "convex/react";
import { RiShieldUserLine, RiUser3Line } from "@remixicon/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { iconProps } from "@/lib/icons";
import { cn } from "@/lib/utils";
import { MAX_INVITES, parseInviteEmails } from "../lib/parse-invite-emails";
import { settingsError } from "../lib/settings-errors";

export type InviteResults = FunctionReturnType<typeof api.invites.inviteTeammates>;

const ROLE_OPTIONS = [
  { value: "member", label: "Member", icon: RiUser3Line },
  { value: "admin", label: "Admin", icon: RiShieldUserLine },
];

/** Invites up to 20 teammates at once, all with the same role. */
export function InviteBar({ onSent }: { onSent: (results: InviteResults) => void }) {
  const inputId = useId();
  const messageId = `${inputId}-message`;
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

  const message =
    problem ?? error ?? `Separate addresses with commas. Up to ${MAX_INVITES} at a time.`;
  const failed = problem !== undefined || error !== null;

  return (
    <form
      noValidate
      onSubmit={(event) => void send(event)}
      aria-label="Invite teammates"
      className="flex flex-col gap-2"
    >
      <Label htmlFor={inputId} className="sr-only">
        Invite by email
      </Label>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <InputGroup className="min-w-0 flex-1" data-disabled={pending || undefined}>
          <InputGroupInput
            id={inputId}
            type="text"
            inputMode="email"
            autoComplete="off"
            placeholder="Add comma separated emails to invite"
            value={text}
            disabled={pending}
            aria-invalid={failed ? true : undefined}
            aria-describedby={messageId}
            // The group draws the focus and error rings; the input's own inset ring would show as a second border and a seam beside the role picker.
            className="focus-visible:border-0 focus-visible:inset-ring-0 aria-invalid:inset-ring-0"
            onChange={(event) => {
              setText(event.target.value);
              setAttempted(false);
              setError(null);
            }}
          />
          <InputGroupAddon align="inline-end">
            <Select
              items={ROLE_OPTIONS}
              value={role}
              disabled={pending}
              onValueChange={(next) => setRole(next === "admin" ? "admin" : "member")}
            >
              <SelectTrigger
                size="sm"
                aria-label="Role for invited people"
                className="h-8 rounded-sm border-0 bg-blue-subtle text-primary focus-visible:inset-ring-0 data-popup-open:inset-ring-0"
              >
                <SelectValue />
              </SelectTrigger>
              {/* The popup is portaled but its clicks still bubble to the addon, which would pull focus to the input. */}
              <SelectContent
                align="end"
                // Icons name each role, so the selected-item check is left out to match the design; the trigger shows the choice.
                className="w-auto min-w-40 [&_[data-slot=select-item]>span:last-child]:hidden"
                onClick={(event) => event.stopPropagation()}
              >
                {ROLE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    <span className="inline-flex items-center gap-2">
                      <option.icon {...iconProps} />
                      {option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InputGroupAddon>
        </InputGroup>
        <Button
          type="submit"
          // Enabled once anything is typed, so pressing it can explain what's wrong.
          disabled={parsed.emails.length === 0 || pending}
          aria-busy={pending}
          className="max-sm:w-full"
        >
          {pending ? "Inviting…" : "Invite"}
        </Button>
      </div>
      <p
        id={messageId}
        role={failed ? "alert" : undefined}
        className={cn("text-body-sm font-normal", failed ? "text-red-600" : "text-gray-500")}
      >
        {message}
      </p>
    </form>
  );
}
