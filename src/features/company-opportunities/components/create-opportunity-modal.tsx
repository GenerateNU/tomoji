"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { RichText } from "@/components/rich-text";
import { SelectableCard } from "@/components/selectable-card";
import { Stepper } from "@/components/stepper";
import { Button } from "@/components/ui/button";
import { errorMessage, errorReason } from "@/lib/errors";
import { formatMoney } from "@/lib/money";
import {
  labelOf,
  useCatalogOptions,
  type CatalogOptions,
} from "../hooks/use-catalog-options";
import {
  EMPTY_OPPORTUNITY_FORM,
  FOLLOWER_RANGES,
  parseOpportunityForm,
  stepOfField,
  validateOpportunityStep,
  type OpportunityFormErrors,
  type OpportunityFormValues,
  type OpportunityInput,
  type OpportunityStep,
} from "../lib/opportunity-form";
import {
  CompensationFields,
  DeliverablesFields,
  DetailsFields,
  EligibilityFields,
  OpenToAllSwitch,
  PolicyFields,
  RequirementsFields,
  type FieldsProps,
} from "./opportunity-fields";

const STEPS: {
  step: OpportunityStep | "confirm";
  label: string;
  heading: string;
}[] = [
  {
    step: "basics",
    label: "Basics",
    heading: "What do you want to call this opportunity?",
  },
  {
    step: "application",
    label: "Application",
    heading: "Who is eligible to apply?",
  },
  {
    step: "payment",
    label: "Payment",
    heading: "How much will creators earn?",
  },
  {
    step: "review",
    label: "Submission review",
    heading: "How will you review creator work?",
  },
  {
    step: "assignments",
    label: "Assignments",
    heading: "What should creators make?",
  },
  { step: "confirm", label: "Confirm", heading: "Review" },
];
const CONFIRM = STEPS.length - 1;

/** Backend reasons that point at one field, with what to tell the user there. */
const FIELD_ERRORS: Record<string, [field: string, message: string]> = {
  invalid_deadline: ["deadlineDate", "Pick a date from today on."],
  deadline_after_campaign_end: [
    "deadlineDate",
    "The deadline must fall before the campaign ends.",
  ],
  invalid_product_access_link: [
    "productAccessLink",
    "Enter a full web address.",
  ],
  ai_review_criteria_required: [
    "deliverables",
    "AI review needs criteria on every assignment.",
  ],
  deliverables_required: ["deliverables", "Add at least one assignment."],
  too_many_niches: ["niches", "Choose at most 5."],
  too_many_skills: ["skills", "Choose at most 5."],
  too_many_languages: ["languages", "Choose at most 5."],
};

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

function focusFirstError() {
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')
      ?.focus();
  });
}

function ReviewMethodFields({ values, onChange }: FieldsProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectableCard
        title="AI review"
        description="Each submission is checked against your criteria automatically."
        checked={values.usesAiReview}
        onCheckedChange={(checked) =>
          checked && onChange({ usesAiReview: true })
        }
      />
      <SelectableCard
        title="Manual review"
        description="Your team approves each submission."
        checked={!values.usesAiReview}
        onCheckedChange={(checked) =>
          checked && onChange({ usesAiReview: false })
        }
      />
    </div>
  );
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
        <div className="flex flex-col gap-6">
          <DetailsFields {...props} only={["title", "description"]} />
          <RequirementsFields {...props} only={["contentRequirements"]} />
        </div>
      );
    case "application":
      return (
        <div className="flex flex-col gap-6">
          <EligibilityFields {...props} catalog={catalog} />
          <RequirementsFields {...props} only={["maxSlots"]} />
          <OpenToAllSwitch
            checked={props.values.isOpenToAll}
            onCheckedChange={(isOpenToAll) => props.onChange({ isOpenToAll })}
          />
          <DetailsFields {...props} only={["deadlineDate"]} />
        </div>
      );
    case "payment":
      return <CompensationFields {...props} />;
    case "review":
      return (
        <div className="flex flex-col gap-6">
          <ReviewMethodFields {...props} />
          <PolicyFields {...props} only={["reviewPolicy"]} />
        </div>
      );
    case "assignments":
      return <DeliverablesFields {...props} />;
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
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-body font-medium text-gray-950">{label}</h3>
        <Button
          variant="secondary-ghost"
          size="sm"
          onClick={onEdit}
          aria-label={`Edit ${label}`}
        >
          Edit
        </Button>
      </div>
      <dl className="grid gap-x-6 gap-y-2 text-body-sm sm:grid-cols-[10rem_1fr]">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-gray-500">{term}</dt>
            <dd className="min-w-0 break-words text-gray-950">{value}</dd>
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
  const names = (
    list: string[] | undefined,
    options: CatalogOptions["niches"],
  ) =>
    list && list.length > 0
      ? list.map((name) => labelOf(options, name)).join(", ")
      : "Any";
  const followers = FOLLOWER_RANGES.find(
    (range) => range.value === input.minFollowerRange,
  );
  return (
    <div className="flex flex-col gap-8">
      <Summary
        label="1 · Basics"
        onEdit={() => onEdit(0)}
        rows={[
          ["Name", input.title],
          [
            "Description",
            <p key="d" className="whitespace-pre-line">
              {input.description}
            </p>,
          ],
          [
            "Requirements",
            <RichText key="r" markdown={input.contentRequirements} />,
          ],
        ]}
      />
      <Summary
        label="2 · Application"
        onEdit={() => onEdit(1)}
        rows={[
          ["Niches", names(input.niches, catalog.niches)],
          ["Skills", names(input.skills, catalog.skills)],
          ["Followers", followers ? `${followers.label} or more` : "Any"],
          ["Spots", input.maxSlots],
          [
            "Claiming",
            input.isGated
              ? "Off: creators apply"
              : "On: eligible creators claim",
          ],
          ["Apply by", date.format(input.deadline - 1)],
        ]}
      />
      <Summary
        label="3 · Payment"
        onEdit={() => onEdit(2)}
        rows={[
          ["Base payment", formatMoney(input.fixedFeeCents)],
          ["CPM", `${formatMoney(input.cpmRateCents)} per 1K views`],
          [
            "Payment cap",
            input.paymentCapCents > 0
              ? formatMoney(input.paymentCapCents)
              : "No cap",
          ],
        ]}
      />
      <Summary
        label="4 · Submission review"
        onEdit={() => onEdit(3)}
        rows={[
          ["Method", input.usesAiReviewDefault ? "AI review" : "Manual review"],
          ["Policy", <RichText key="p" markdown={input.reviewPolicy} />],
        ]}
      />
      <Summary
        label="5 · Assignments"
        onEdit={() => onEdit(4)}
        rows={(input.deliverables ?? []).map((deliverable, index) => [
          `Assignment ${index + 1}`,
          deliverable.title,
        ])}
      />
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
  const [values, setValues] = useState<OpportunityFormValues>(
    EMPTY_OPPORTUNITY_FORM,
  );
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

  function goTo(index: number) {
    setStep(index);
    setError(null);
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
    const found = validateOpportunityStep(values, current, context);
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
        title="Your opportunity is live"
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
          {live.title} is open to eligible creators until{" "}
          {date.format(live.deadline - 1)}.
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
      title="Create an opportunity"
      className="sm:max-w-2xl"
      footer={
        <>
          <Button
            variant="secondary-ghost"
            className="mr-auto"
            onClick={() => save("draft")}
            disabled={saving !== null}
          >
            {saving === "draft" ? "Saving…" : "Save as draft"}
          </Button>
          {step > 0 && (
            <Button
              variant="secondary-subtle"
              onClick={() => goTo(step - 1)}
              disabled={saving !== null}
            >
              Back
            </Button>
          )}
          {step < CONFIRM ? (
            <Button onClick={next}>Continue</Button>
          ) : (
            <Button
              onClick={() => save("open")}
              disabled={saving !== null || !canPublish}
            >
              {saving === "open" ? "Publishing…" : "Publish opportunity"}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <Stepper steps={STEPS.map((s) => s.label)} current={step} />
        <h3 className="text-body-lg font-medium text-gray-950">{current.heading}</h3>
        {current.step === "confirm" ? (
          input && <ConfirmStep input={input} catalog={catalog} onEdit={goTo} />
        ) : (
          <StepFields step={current.step} props={props} catalog={catalog} />
        )}
        {step === CONFIRM && !canPublish && (
          <p className="text-body-sm text-gray-500">
            This campaign isn’t live yet, so save the opportunity as a draft for
            now.
          </p>
        )}
        {error && (
          <p role="alert" className="text-body-sm text-red-600">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
