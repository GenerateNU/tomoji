"use client";

import { useRef, useState, type ReactElement, type SubmitEvent } from "react";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from "@/components/ui/dialog";
import { useAction } from "convex/react";
import { toast } from "sonner";
import type { FunctionArgs } from "convex/server";
import { api } from "@convex/_generated/api";
import { Button } from "@/components/ui/button";
import { FormField } from "@/features/auth/components/form-field";
import { FormAlert } from "@/features/auth/components/form-alert";
import { email, required, validateField } from "@/features/auth/lib/form";
import { invitationError } from "@/features/team/lib/invitation-errors";

/** Lets company admins invite one teammate without changing existing members. */
export function InviteTeammate({ trigger }: { trigger?: ReactElement }) {
  const invite = useAction(api.invites.inviteTeammate);
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [role, setRole] =
    useState<FunctionArgs<typeof api.invites.inviteTeammate>["role"]>("member");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);

  /** Prevents duplicate sends and keeps failed input available for correction. */
  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const problem = validateField("email", address, [required("Email required"), email()]);
    setFieldError(problem);
    if (problem) {
      emailInput.current?.focus();
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await invite({ email: address.trim(), role });
      toast.success(`Invitation sent to ${address.trim()}.`);
      setAddress("");
      setRole("member");
      setOpen(false);
    } catch (error) {
      setError(invitationError(error, "send"));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className="space-y-2 sm:max-w-sm">
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!inFlight.current) setOpen(next);
        }}
      >
        <DialogTrigger render={trigger ?? <Button className="min-h-11 rounded-full px-5" />}>
          {trigger ? undefined : "Invite New Members"}
        </DialogTrigger>
        <DialogContent
          showCloseButton={false}
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl p-6 text-sm sm:max-w-xl sm:p-8"
        >
          <DialogTitle className="text-2xl font-semibold">Invite a teammate</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-muted-foreground">
            Add one teammate to manage your campaigns.
          </DialogDescription>
          <form onSubmit={send} noValidate className="mt-6 space-y-5">
            <fieldset disabled={pending} className="space-y-5">
              <legend className="mb-3 font-medium">Select role</legend>
              <div className="grid grid-cols-2 gap-3">
                {(["admin", "member"] as const).map((value) => (
                  <label
                    key={value}
                    className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring"
                  >
                    <input
                      type="radio"
                      name="role"
                      value={value}
                      checked={role === value}
                      onChange={() => setRole(value)}
                      className="accent-current"
                    />
                    {value === "admin" ? "Admin" : "Member"}
                  </label>
                ))}
              </div>
              <FormField
                ref={emailInput}
                label="Email"
                type="email"
                required
                autoComplete="email"
                value={address}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setFieldError(null);
                  setError(null);
                }}
                error={fieldError ?? undefined}
                hint="Invite one teammate at a time."
                className="min-h-11"
              />
              <Button type="submit" className="min-h-11 w-full">
                {pending ? "Sending…" : "Send invitation"}
              </Button>
            </fieldset>
            <FormAlert message={error} />
            <DialogClose
              disabled={pending}
              render={<Button variant="secondary-subtle" className="min-h-11" />}
            >
              Cancel
            </DialogClose>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
