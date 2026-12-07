"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiPencilLine, RiSparkling2Fill, RiUserLine } from "@remixicon/react";
import { useMutation } from "convex/react";
import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Banner } from "@/components/banner";
import { IconContainer } from "@/components/icon-container";
import { Modal } from "@/components/modal";
import { MultiSelectField } from "@/components/multi-select-field";
import { RichText } from "@/components/rich-text";
import { SelectField } from "@/components/select-field";
import { Stepper } from "@/components/stepper";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { errorMessage, errorReason } from "@/lib/errors";
import { PAYMENT_CARD_REQUIRED } from "@/features/payouts/lib/payout-errors";
import { formatMoney } from "@/lib/money";
import { onMoneyInput } from "@/lib/money-input";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { labelOf, useCatalogOptions, type CatalogOptions } from "../hooks/use-catalog-options";
import {
  EMPTY_OPPORTUNITY_FORM,
  FOLLOWER_RANGES,
  type FollowerRange,
  parseOpportunityForm,
  stepOfField,
  validateOpportunityStep,
  type OpportunityFormErrors,
  type OpportunityFormValues,
  type OpportunityInput,
  type OpportunityStep,
} from "../lib/opportunity-form";
import { DetailsFields, PolicyFields, type FieldsProps } from "./opportunity-fields";

const STEPS: {
  step: OpportunityStep | "confirm";
  label: string;
}[] = [
  {
    step: "basics",
    label: "Basics",
  },
  {
    step: "application",
    label: "Application",
  },
  {
    step: "payment",
    label: "Payment",
  },
  {
    step: "review",
    label: "Submission review",
  },
  { step: "confirm", label: "Confirm" },
];
const CONFIRM = STEPS.length - 1;

/** Backend reasons that point at one field, with what to tell the user there. */
const FIELD_ERRORS: Record<string, [field: string, message: string]> = {
  invalid_deadline: ["deadlineDate", "Pick a date from today on."],
  deadline_after_campaign_end: ["deadlineDate", "The deadline must fall before the campaign ends."],
  invalid_product_access_link: ["productAccessLink", "Enter a full web address."],
  ai_review_criteria_required: ["deliverables", "AI review needs criteria on every assignment."],
  too_many_niches: ["niches", "Choose at most 5."],
  too_many_skills: ["skills", "Choose at most 5."],
  too_many_languages: ["languages", "Choose at most 5."],
};

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

function focusFirstError() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
  });
}

const REVIEW_METHODS = [
  {
    ai: true,
    title: "AI review",
    description: "Each submission is checked against your requirements automatically.",
    icon: RiSparkling2Fill,
  },
  {
    ai: false,
    title: "Manual review",
    description: "Your team approves each submission.",
    icon: RiUserLine,
  },
] as const;

/** Two radio cards, as in the prototype: icon left, radio dot right. */
function ReviewMethodFields({ values, onChange }: FieldsProps) {
  return (
    <div role="radiogroup" aria-label="Review method" className="grid gap-4 sm:grid-cols-2">
      {REVIEW_METHODS.map(({ ai, title, description, icon }) => {
        const checked = values.usesAiReview === ai;
        return (
          <button
            key={title}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange({ usesAiReview: ai })}
            className={cn(
              "flex cursor-pointer items-start gap-4 rounded-lg border p-5 text-left transition-colors",
              checked
                ? "border-blue-primary bg-blue-superlight"
                : "border-gray-200 bg-gray-0 hover:border-gray-300",
              focusRing,
            )}
          >
            <IconContainer tone={checked ? "success" : "neutral"} icon={icon} className="size-10" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-body-lg font-medium text-gray-950">{title}</span>
              <span className="text-body text-gray-500">{description}</span>
            </span>
            <span
              aria-hidden
              className={cn(
                "mt-0.5 size-5 shrink-0 rounded-full border",
                checked ? "border-[6px] border-blue-primary" : "border-gray-400",
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

function Question({ children }: { children: ReactNode }) {
  return <h3 className="text-body-lg font-medium text-gray-950">{children}</h3>;
}

function dateInput(timestamp: number): string {
  const day = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** Eligibility, spots, claiming and the deadline, laid out as in the prototype. */
function ApplicationStep({
  values,
  errors,
  onChange,
  campaignEndsAt,
  catalog,
}: FieldsProps & { catalog: CatalogOptions }) {
  const id = useId();
  const [today] = useState(() => dateInput(Date.now()));
  const multi = (field: "niches" | "skills", label: string, options: CatalogOptions["niches"]) => (
    <MultiSelectField
      label={label}
      placeholder={options === undefined ? "Loading…" : `Select ${label.toLowerCase()}`}
      searchPlaceholder={`Search ${label.toLowerCase()}`}
      options={options ?? []}
      disabled={options === undefined}
      value={values[field]}
      onValueChange={(next) => onChange({ [field]: next })}
      error={errors[field]}
    />
  );
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col gap-4">
        <Question>Who is eligible to apply?</Question>
        {multi("niches", "Niches", catalog.niches)}
        {multi("skills", "Required skills", catalog.skills)}
        <SelectField
          label="Follower count"
          placeholder="Select a minimum"
          options={[{ value: "none", label: "No minimum" }, ...FOLLOWER_RANGES]}
          value={values.minFollowerRange === "" ? null : values.minFollowerRange}
          onValueChange={(next) =>
            onChange({
              minFollowerRange: next === null || next === "none" ? "" : (next as FollowerRange),
            })
          }
          error={errors.minFollowerRange}
        />
      </section>
      <section className="flex flex-col gap-4">
        <Question>Number of spots available</Question>
        <TextField
          aria-label="Number of spots available"
          inputMode="numeric"
          value={values.maxSlots}
          onChange={(event) => onChange({ maxSlots: event.target.value.replace(/\D/g, "") })}
          error={errors.maxSlots}
          placeholder={"10"}
        />
      </section>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <h3 id={`${id}-claim`} className="text-body-lg font-medium text-gray-950">
            Allow anyone matching eligibility requirements to claim a spot
          </h3>
          <Switch
            aria-labelledby={`${id}-claim`}
            checked={values.isOpenToAll}
            onCheckedChange={(isOpenToAll) => onChange({ isOpenToAll })}
          />
        </div>
        {values.isOpenToAll && (
          <p className="text-body-sm text-gray-500">
            Creators who match the eligibility above can claim a spot right away, until spots run
            out or applications close.
          </p>
        )}
      </section>
      <section className="flex flex-col gap-4">
        <Question>When do applications close?</Question>
        <TextField
          label="Deadline to apply"
          required
          type="date"
          min={today}
          max={campaignEndsAt === undefined ? undefined : dateInput(campaignEndsAt - 1)}
          value={values.deadlineDate}
          onChange={(event) => onChange({ deadlineDate: event.target.value })}
          error={errors.deadlineDate}
        />
      </section>
    </div>
  );
}

const MONEY = /^\d+(\.\d{1,2})?$/;
const EXAMPLE_VIEWS = 200_000;

/** Base payment, CPM and the cap, with a worked example once the numbers are in. */
function PaymentStep({ values, errors, onChange }: FieldsProps) {
  const dollar = <span className="text-body text-gray-500">$</span>;
  const usd = <span className="text-body text-gray-500">USD</span>;
  const base = cents(values.fixedFee);
  const cpm = cents(values.cpmRate);
  const cap = cents(values.paymentCap);
  const views = cpm === null ? null : Math.round((cpm * EXAMPLE_VIEWS) / 1000);
  const field = (name: "fixedFee" | "cpmRate" | "paymentCap", label: string, helper: string) => (
    <TextField
      label={label}
      required
      inputMode="decimal"
      placeholder="0"
      leading={dollar}
      trailing={usd}
      value={values[name]}
      onChange={(event) => onMoneyInput(event, (value) => onChange({ [name]: value }))}
      error={errors[name]}
      helper={helper}
    />
  );
  return (
    <section className="flex flex-col gap-4">
      <Question>How much will creators earn?</Question>
      {field("fixedFee", "Base payment", "Paid once for each approved post.")}
      {field("cpmRate", "CPM", "Paid for every 1,000 views.")}
      {field("paymentCap", "Payment cap", "The most one creator can earn, base and CPM together.")}
      {base !== null && views !== null && (
        <Banner tone="neutral">
          Example: 200K views pays {formatMoney(base)} + {formatMoney(views)} CPM ={" "}
          {formatMoney(base + views)}
          {cap !== null && cap > 0 && base + views > cap ? `, capped at ${formatMoney(cap)}` : ""}.
        </Banner>
      )}
    </section>
  );
}

/** Dollars typed in a payment field, as cents; null when blank or malformed. */
function cents(value: string): number | null {
  const trimmed = value.trim().replaceAll(",", "");
  return MONEY.test(trimmed) ? Math.round(Number(trimmed) * 100) : null;
}

/** The prototype requires all three amounts, and a cap no lower than the base. */
function paymentErrors(values: OpportunityFormValues): OpportunityFormErrors {
  const found: OpportunityFormErrors = {};
  for (const name of ["fixedFee", "cpmRate", "paymentCap"] as const) {
    if (values[name].trim() === "") found[name] = "Enter an amount.";
  }
  const base = cents(values.fixedFee);
  const cap = cents(values.paymentCap);
  if (!found.paymentCap && base !== null && cap !== null && cap < base) {
    found.paymentCap = "The cap can’t be lower than the base payment.";
  }
  return found;
}

function StepFields({
  step,
  props,
  catalog,
}: {
  step: OpportunityStep;
  props: FieldsProps;
  catalog: CatalogOptions;
}) {
  switch (step) {
    case "basics":
      return (
        <div className="flex flex-col gap-10">
          <section className="flex flex-col gap-4">
            <Question>What do you want to call this opportunity?</Question>
            <DetailsFields {...props} only={["title"]} />
          </section>
          <section className="flex flex-col gap-4">
            <Question>Describe this opportunity</Question>
            <DetailsFields {...props} only={["description"]} />
          </section>
        </div>
      );
    case "application":
      return <ApplicationStep {...props} catalog={catalog} />;
    case "payment":
      return <PaymentStep {...props} />;
    case "review":
      return (
        <div className="flex flex-col gap-10">
          <section className="flex flex-col gap-4">
            <Question>How will you review creator work?</Question>
            <ReviewMethodFields {...props} />
          </section>
          <section className="flex flex-col gap-4">
            <Question>Review policy</Question>
            <PolicyFields {...props} only={["reviewPolicy"]} />
          </section>
        </div>
      );
  }
}

function Summary({
  label,
  onEdit,
  rows,
}: {
  label: string;
  onEdit: () => void;
  rows: [string, ReactNode][];
}) {
  return (
    <section className="flex flex-col gap-3 rounded-lg bg-gray-25 p-4">
      <div className="flex items-center justify-between gap-4">
        <h4 className="text-body-sm font-medium text-gray-950">{label}</h4>
        <Button
          variant="secondary-ghost"
          size="sm"
          icon={RiPencilLine}
          onClick={onEdit}
          aria-label={`Edit ${label}`}
        >
          Edit
        </Button>
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1.5 text-body-xs">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-gray-500">{term}</dt>
            <dd className="line-clamp-3 min-w-0 break-words text-gray-950 [&_*]:m-0 [&_*]:text-body-xs">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ConfirmStep({
  input,
  catalog,
  onEdit,
}: {
  input: OpportunityInput;
  catalog: CatalogOptions;
  onEdit: (step: number) => void;
}) {
  const names = (list: string[] | undefined, options: CatalogOptions["niches"]) =>
    list && list.length > 0 ? list.map((name) => labelOf(options, name)).join(", ") : "Any";
  const followers = FOLLOWER_RANGES.find((range) => range.value === input.minFollowerRange);
  const basics = (
    <Summary
      label="1 · Basics"
      onEdit={() => onEdit(0)}
      rows={[
        ["Name", input.title],
        ["Description", input.description],
      ]}
    />
  );
  const application = (
    <Summary
      label="2 · Application"
      onEdit={() => onEdit(1)}
      rows={[
        ["Niches", names(input.niches, catalog.niches)],
        ["Skills", names(input.skills, catalog.skills)],
        ["Followers", followers?.label ?? "Any"],
        ["Spots", input.maxSlots],
        ["Claiming", input.isGated ? "Off: creators apply" : "On: eligible creators claim"],
        ["Apply by", date.format(input.deadline - 1)],
      ]}
    />
  );
  const payment = (
    <Summary
      label="3 · Payment"
      onEdit={() => onEdit(2)}
      rows={[
        ["Base payment", `${formatMoney(input.fixedFeeCents)} USD`],
        ["CPM", `${formatMoney(input.cpmRateCents)} USD`],
        ["Payment cap", `${formatMoney(input.paymentCapCents)} USD`],
      ]}
    />
  );
  const review = (
    <Summary
      label="4 · Submission review"
      onEdit={() => onEdit(3)}
      rows={[
        ["Method", input.usesAiReviewDefault ? "AI review" : "Manual review"],
        [
          "Policy",
          <span key="p" className="line-clamp-1">
            <RichText markdown={input.reviewPolicy} />
          </span>,
        ],
      ]}
    />
  );
  return (
    // As in the prototype: Basics and Payment on the left, the rest on the right.
    <div className="grid items-start gap-4 sm:grid-cols-2">
      <div className="flex flex-col gap-4">
        {basics}
        {payment}
      </div>
      <div className="flex flex-col gap-4">
        {application}
        {review}
      </div>
    </div>
  );
}

/** Creates an opportunity in a campaign, step by step, as a draft or live. */
export function CreateOpportunityModal({
  campaign,
  open,
  onOpenChange,
  onView,
}: {
  campaign: Doc<"campaigns">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onView: (opportunityId: Id<"opportunities">) => void;
}) {
  const create = useMutation(api.opportunities.create);
  const catalog = useCatalogOptions();
  const [now] = useState(() => Date.now());
  const context = { now, campaignEndsAt: campaign.endsAt };
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<OpportunityFormValues>(EMPTY_OPPORTUNITY_FORM);
  const [errors, setErrors] = useState<OpportunityFormErrors>({});
  const [input, setInput] = useState<OpportunityInput | null>(null);
  const [saving, setSaving] = useState<"open" | "draft" | null>(null);
  const [live, setLive] = useState<{
    id: Id<"opportunities">;
    title: string;
    deadline: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Creators only see opportunities in a live campaign.
  const canPublish = campaign.status === "open";

  function reset() {
    setStep(0);
    setValues(EMPTY_OPPORTUNITY_FORM);
    setErrors({});
    setInput(null);
    setLive(null);
    setError(null);
  }

  function close(next: boolean) {
    if (saving !== null) return;
    onOpenChange(next);
    if (!next) reset();
  }

  const body = useRef<HTMLDivElement>(null);
  function goTo(index: number) {
    setStep(index);
    setError(null);
    body.current?.scrollTo({ top: 0 });
  }

  /** Sends the user to the first step with a problem. */
  function showErrors(found: OpportunityFormErrors) {
    setErrors(found);
    const first = stepOfField(Object.keys(found)[0]);
    goTo(STEPS.findIndex((s) => s.step === first));
    focusFirstError();
  }

  function next() {
    const current = STEPS[step].step as OpportunityStep;
    const found = {
      ...validateOpportunityStep(values, current, context),
      ...(current === "payment" ? paymentErrors(values) : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return focusFirstError();
    if (step + 1 === CONFIRM) {
      const parsed = parseOpportunityForm(values, context);
      if (parsed.errors) return showErrors(parsed.errors);
      setInput(parsed.input);
    }
    goTo(step + 1);
  }

  async function save(status: "open" | "draft") {
    if (saving !== null) return;
    const parsed = parseOpportunityForm(values, context);
    if (parsed.errors) {
      showErrors(parsed.errors);
      setError("Finish the highlighted fields first.");
      return;
    }
    setSaving(status);
    setError(null);
    try {
      const id = await create({
        ...parsed.input,
        campaignId: campaign._id,
        status,
      });
      if (status === "draft") {
        toast.success(`${parsed.input.title} was saved as a draft.`);
        onOpenChange(false);
        reset();
      } else {
        setLive({
          id,
          title: parsed.input.title,
          deadline: parsed.input.deadline,
        });
      }
    } catch (caught) {
      const reason = errorReason(caught);
      const field = reason === null ? undefined : FIELD_ERRORS[reason];
      if (field) {
        showErrors({ [field[0]]: field[1] });
        setError("Fix the highlighted answer, then try again.");
      } else {
        setError(
          errorMessage(caught, {
            invalid_state:
              reason === "campaign_not_open"
                ? "This campaign isn’t live, so the opportunity can only be saved as a draft."
                : reason === "payment_method_required"
                  ? `${PAYMENT_CARD_REQUIRED} You can save it as a draft for now.`
                  : "Check the opportunity’s details, then try again.",
            not_found: "This campaign is no longer available.",
          }),
        );
      }
    } finally {
      setSaving(null);
    }
  }

  if (live) {
    return (
      <Modal
        open={open}
        onOpenChange={close}
        title={<span className="text-heading-sm">Your opportunity is live</span>}
        // The design system's sm modal.
        className="sm:max-w-[33rem]"
        footer={
          <>
            <Button variant="secondary-subtle" onClick={reset}>
              Create another
            </Button>
            <Button
              onClick={() => {
                onView(live.id);
                close(false);
              }}
            >
              View opportunity
            </Button>
          </>
        }
      >
        <p className="text-body text-gray-500">
          {live.title} is open to eligible creators until {date.format(live.deadline - 1)}.
        </p>
      </Modal>
    );
  }

  const props: FieldsProps = {
    values,
    errors,
    onChange: (changes) => setValues((current) => ({ ...current, ...changes })),
    campaignEndsAt: campaign.endsAt,
  };
  const current = STEPS[step];

  return (
    <Modal
      open={open}
      onOpenChange={close}
      // Once it has a name, the flow is titled by it, as in the prototype.
      title={
        <span className="text-heading-sm">
          {step > 0 && values.title.trim() !== "" ? values.title.trim() : "Create an opportunity"}
        </span>
      }
      // The design system's xl modal: 1040 × 800.
      className="h-[min(50rem,calc(100dvh-32px))] sm:max-w-[65rem]"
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
          <Button
            variant="secondary-ghost"
            onClick={() => goTo(step - 1)}
            disabled={step === 0 || saving !== null}
          >
            Back
          </Button>
          {step < CONFIRM ? (
            <Button onClick={next}>Continue</Button>
          ) : (
            <Button onClick={() => save("open")} disabled={saving !== null || !canPublish}>
              {saving === "open" ? "Publishing…" : "Publish opportunity"}
            </Button>
          )}
        </>
      }
    >
      {/* The stepper stays put while the step's fields scroll under it. */}
      <div className="flex h-full flex-col gap-8">
        <Stepper steps={STEPS.map((s) => s.label)} current={step} className="shrink-0" />
        <div ref={body} className="-m-1 flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-1">
          {current.step === "confirm" ? (
            input && (
              <section className="flex flex-col gap-4">
                <Question>Review</Question>
                <ConfirmStep input={input} catalog={catalog} onEdit={goTo} />
              </section>
            )
          ) : (
            <StepFields step={current.step} props={props} catalog={catalog} />
          )}
          {step === CONFIRM && !canPublish && (
            <p className="text-body-sm text-gray-500">
              This campaign isn’t live yet, so save the opportunity as a draft for now.
            </p>
          )}
          {error && (
            <p role="alert" className="text-body-sm text-red-600">
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
