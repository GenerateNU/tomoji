"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { TextAreaField } from "@/components/text-area-field";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { DESCRIPTION_MAX_LENGTH } from "../lib/campaign-form";

type Values = { title: string; budget: string; description: string };
type Errors = Partial<Record<keyof Values, string>>;

const EMPTY: Values = { title: "", budget: "", description: "" };
const MONEY = /^\d+(\.\d{1,2})?$/;

/** "12323.456" → "12,323.45": digits, one point, two decimals, grouped with commas. */
export function formatBudgetInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, "");
  const point = cleaned.indexOf(".");
  const whole = (point === -1 ? cleaned : cleaned.slice(0, point)).replace(/^0+(?=\d)/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return point === -1
    ? grouped
    : `${grouped}.${cleaned
        .slice(point + 1)
        .replace(/\./g, "")
        .slice(0, 2)}`;
}

function validate(values: Values): Errors {
  const errors: Errors = {};
  if (values.title.trim() === "") errors.title = "Give your campaign a name";
  const budget = values.budget.trim().replaceAll(",", "");
  if (budget === "") errors.budget = "Enter a budget for this campaign";
  else if (!MONEY.test(budget)) errors.budget = "Enter dollars, like 5000 or 5000.00";
  if (values.description.trim() === "") {
    errors.description = "Add a description for your campaign";
  }
  return errors;
}

/** Creates a campaign as a draft or live, as in the prototype: no scheduling. */
export function CreateCampaignModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const create = useMutation(api.campaigns.create);
  const [values, setValues] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState<"open" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const dirty = Object.values(values).some((value) => value.trim() !== "");

  function reset() {
    setValues(EMPTY);
    setErrors({});
    setError(null);
    setDiscarding(false);
  }

  function close() {
    onOpenChange(false);
    reset();
  }

  function change(changes: Partial<Values>) {
    setValues((current) => ({ ...current, ...changes }));
    // A field's error clears once it's edited.
    setErrors((current) => {
      const next = { ...current };
      for (const key of Object.keys(changes)) delete next[key as keyof Values];
      return next;
    });
  }

  async function save(status: "open" | "draft") {
    if (saving !== null) return;
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setDiscarding(false);
      return;
    }
    setSaving(status);
    setError(null);
    try {
      const title = values.title.trim();
      const campaignId = await create({
        title,
        description: values.description.trim(),
        budgetCents: Math.round(Number(values.budget.trim().replaceAll(",", "")) * 100),
        // No scheduling in the prototype: a campaign starts when it's created.
        startsAt: Date.now(),
        status,
      });
      close();
      if (status === "draft") toast.success(`${title} was saved as a draft.`);
      else router.push(`/campaigns/${campaignId}?created=1`);
    } catch (caught) {
      setDiscarding(false);
      setError(
        errorMessage(caught, { invalid_state: "Check the campaign’s details, then try again." }),
      );
    } finally {
      setSaving(null);
    }
  }

  const dollar = <span className="text-body text-gray-500">$</span>;
  const usd = <span className="text-body text-gray-500">USD</span>;

  return (
    <>
      <Modal
        open={open && !discarding}
        onOpenChange={(next) => {
          if (next || saving !== null) return;
          if (dirty) setDiscarding(true);
          else close();
        }}
        title={<span className="text-heading-sm">Create campaign</span>}
        // The design system's md modal.
        className="sm:max-w-[40rem]"
        footer={
          <>
            <Button
              variant="secondary-subtle"
              className="mr-auto"
              onClick={() => save("draft")}
              disabled={saving !== null}
            >
              {saving === "draft" ? "Saving…" : "Save as draft"}
            </Button>
            <Button onClick={() => save("open")} disabled={saving !== null}>
              {saving === "open" ? "Creating…" : "Create campaign"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-8">
          <TextField
            label="Campaign name"
            required
            placeholder="Campaign name"
            value={values.title}
            onChange={(event) => change({ title: event.target.value })}
            error={errors.title}
            helper="This won’t be visible to creators."
          />
          <TextField
            label="Budget"
            required
            inputMode="decimal"
            placeholder="0"
            leading={dollar}
            trailing={usd}
            value={values.budget}
            onChange={(event) => {
              const input = event.target;
              // Keep the caret after the same number of digits once commas move.
              const digitsBefore = input.value
                .slice(0, input.selectionStart ?? input.value.length)
                .replace(/[^\d.]/g, "").length;
              const budget = formatBudgetInput(input.value);
              change({ budget });
              requestAnimationFrame(() => {
                let caret = 0;
                for (let seen = 0; caret < budget.length && seen < digitsBefore; caret++) {
                  if (/[\d.]/.test(budget[caret])) seen++;
                }
                input.setSelectionRange(caret, caret);
              });
            }}
            error={errors.budget}
            helper="A planning number for tracking spend. Creators keep getting paid if you go over it."
          />
          <TextAreaField
            label="Description"
            required
            placeholder="Provide a description for your campaign..."
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={values.description}
            onChange={(event) => change({ description: event.target.value })}
            error={errors.description}
          />
          {error && (
            <p role="alert" className="text-body-sm text-red-600">
              {error}
            </p>
          )}
        </div>
      </Modal>
      <Modal
        open={open && discarding}
        onOpenChange={(next) => !next && setDiscarding(false)}
        title={<span className="text-heading-sm">Discard campaign?</span>}
        // The design system's sm modal.
        className="sm:max-w-[33rem]"
        footer={
          <>
            <Button
              variant="secondary-subtle"
              className="mr-auto"
              onClick={() => save("draft")}
              disabled={saving !== null}
            >
              Save as draft
            </Button>
            <Button variant="destructive" onClick={close} disabled={saving !== null}>
              Discard
            </Button>
          </>
        }
      >
        <p className="text-body text-gray-500">
          What you’ve entered will be lost unless you save a draft.
        </p>
      </Modal>
    </>
  );
}
