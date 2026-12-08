"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useId, useRef, useState, type ComponentProps, type FormEvent } from "react";
import { toast } from "sonner";
import { Modal } from "@/components/modal";
import { Spinner } from "@/components/spinner";
import { TextAreaField } from "@/components/text-area-field";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "../components/confirm-dialog";
import { deliverableErrorMessage } from "./lib/deliverable-rules";
import {
  MAX_CRITERIA,
  criteriaFromText,
  criteriaProblem,
  criteriaToText,
} from "./lib/review-criteria";

// The server allows 200 and 5,000 (convex/models/deliverableDrafts.ts); the
// design caps the description at 1,000, so the form holds new text to that.
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 1000;

type Field = "title" | "description" | "criteria";
type Values = Record<Field, string>;

function fieldProblem(field: Field, value: string, requireCriteria: boolean): string | null {
  const trimmed = value.trim();
  if (field === "title") {
    if (!trimmed) return "Add a title.";
    if (trimmed.length > MAX_TITLE) return `Keep the title under ${MAX_TITLE} characters.`;
    return null;
  }
  if (field === "description") {
    if (!trimmed) return "Describe what creators should make.";
    // Only an older, longer description can get here; the field stops typing at the cap.
    if (value.length > MAX_DESCRIPTION) return "Shorten the description to 1,000 characters.";
    return null;
  }
  return criteriaProblem(value, { required: requireCriteria });
}

function initialValues(deliverable: Doc<"deliverables"> | undefined): Values {
  return {
    title: deliverable?.title ?? "",
    description: deliverable?.description ?? "",
    criteria: criteriaToText(deliverable?.reviewCriteria ?? []),
  };
}

type DeliverableFormModalProps = {
  open: boolean;
  /** Called once the modal should close: after a save, or a close with nothing to lose. */
  onClose: () => void;
  opportunityId: Id<"opportunities">;
  /** The assignment to edit; omit to create one. */
  deliverable?: Doc<"deliverables">;
  /** AI review is on for the opportunity, so the server requires criteria. */
  requireCriteria: boolean;
  onSaved: (deliverableId: Id<"deliverables">) => void;
  /** Where focus goes once the modal closes; the default is the control that opened it. */
  finalFocus?: ComponentProps<typeof Modal>["finalFocus"];
};

/**
 * Creates or edits one assignment (a backend deliverable) in its own modal over
 * the opportunity: its title, the description creators read, and the criteria
 * a review checks. Closing with unsaved changes asks first.
 */
export function DeliverableFormModal({
  open,
  onClose,
  deliverable,
  finalFocus,
  ...formProps
}: DeliverableFormModalProps) {
  const formId = useId();
  const [dirty, setDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  // A fresh form each time the modal opens, so a discarded draft doesn't come back.
  const [session, setSession] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSession((count) => count + 1);
      setDirty(false);
      setDiscarding(false);
    }
  }

  function requestClose() {
    if (submitting) return;
    if (dirty) setDiscarding(true);
    else onClose();
  }

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
      }}
      // The sandbox's 24px heading sits between the Modal's 18px and 28px sizes.
      title={
        <span className="text-heading-sm">
          {deliverable ? `Edit ${deliverable.title}` : "New assignment"}
        </span>
      }
      finalFocus={finalFocus}
      // Nested dialogs skip the backdrop, so a shadow lifts it off the modal below.
      className="shadow-overlay sm:max-w-[40rem]"
      footer={
        <Button type="submit" form={formId} disabled={submitting}>
          {submitting ? <Spinner size={16} label="Saving" className="text-current" /> : null}
          {deliverable ? "Update assignment" : "Create assignment"}
        </Button>
      }
    >
      <DeliverableForm
        key={session}
        id={formId}
        deliverable={deliverable}
        onDirtyChange={setDirty}
        onSubmittingChange={setSubmitting}
        {...formProps}
      />
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Discard changes?"
        description="Your unsaved changes will be lost."
        cancelLabel="Keep editing"
        confirmLabel="Discard"
        confirmVariant="destructive-subtle"
        pending={false}
        error={null}
        onConfirm={() => {
          setDiscarding(false);
          onClose();
        }}
      />
    </Modal>
  );
}

type DeliverableFormProps = {
  id: string;
  opportunityId: Id<"opportunities">;
  deliverable?: Doc<"deliverables">;
  requireCriteria: boolean;
  onSaved: (deliverableId: Id<"deliverables">) => void;
  onDirtyChange: (dirty: boolean) => void;
  onSubmittingChange: (submitting: boolean) => void;
};

/** The fields; the modal's footer submits it through the form's `id`. */
function DeliverableForm({
  id,
  opportunityId,
  deliverable,
  requireCriteria,
  onSaved,
  onDirtyChange,
  onSubmittingChange,
}: DeliverableFormProps) {
  const create = useMutation(api.deliverables.create);
  const update = useMutation(api.deliverables.update);
  const existingCriteria = deliverable?.reviewCriteria ?? [];
  const [initial] = useState(() => initialValues(deliverable));
  const [values, setValues] = useState<Values>(initial);
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  // Opening a stacked modal moves focus around before the user does anything,
  // so leaving a field only counts once it has been typed in.
  const edited = useRef<Partial<Record<Field, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const criteriaRef = useRef<HTMLTextAreaElement>(null);

  const problems: Record<Field, string | null> = {
    title: fieldProblem("title", values.title, requireCriteria),
    description: fieldProblem("description", values.description, requireCriteria),
    criteria: fieldProblem("criteria", values.criteria, requireCriteria),
  };
  const shown = (field: Field) => (touched[field] ? (problems[field] ?? undefined) : undefined);

  function setSubmittingBoth(next: boolean) {
    setSubmitting(next);
    onSubmittingChange(next);
  }

  const bind = (field: Field) => ({
    value: values[field],
    onChange: (event: { target: { value: string } }) => {
      edited.current[field] = true;
      const next = { ...values, [field]: event.target.value };
      setValues(next);
      onDirtyChange((Object.keys(next) as Field[]).some((key) => next[key] !== initial[key]));
    },
    onBlur: () => {
      if (edited.current[field]) setTouched((current) => ({ ...current, [field]: true }));
    },
    error: shown(field),
    disabled: submitting,
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setTouched({ title: true, description: true, criteria: true });
    const firstInvalid = (["title", "description", "criteria"] as const).find(
      (field) => problems[field] !== null,
    );
    if (firstInvalid) {
      const target = { title: titleRef, description: descriptionRef, criteria: criteriaRef }[
        firstInvalid
      ];
      target.current?.focus();
      return;
    }
    setSubmittingBoth(true);
    setFormError(null);
    const reviewCriteria = criteriaFromText(values.criteria, existingCriteria);
    try {
      if (deliverable) {
        await update({
          deliverableId: deliverable._id,
          title: values.title,
          description: values.description,
          // An empty list clears criteria, which manual-review opportunities allow.
          reviewCriteria,
        });
        toast.success("Assignment saved.");
        onSaved(deliverable._id);
      } else {
        const deliverableId = await create({
          opportunityId,
          title: values.title,
          description: values.description,
          ...(reviewCriteria.length > 0 ? { reviewCriteria } : {}),
        });
        toast.success("Assignment created.");
        onSaved(deliverableId);
      }
      setSubmittingBoth(false);
    } catch (error) {
      setFormError(deliverableErrorMessage(error));
      setSubmittingBoth(false);
    }
  }

  return (
    <form
      id={id}
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-6"
      aria-busy={submitting}
    >
      <TextField
        ref={titleRef}
        label="Assignment title"
        required
        placeholder="E.g. Build a web app with Opus"
        maxLength={MAX_TITLE}
        autoFocus
        className="sm:max-w-[19rem]"
        {...bind("title")}
      />
      <TextAreaField
        ref={descriptionRef}
        label="Description"
        required
        placeholder="Describe the post, article or video creators should make"
        maxLength={MAX_DESCRIPTION}
        rows={8}
        {...bind("description")}
      />
      <TextAreaField
        ref={criteriaRef}
        label="Review criteria"
        required={requireCriteria}
        placeholder={"Disclose the sponsorship with #ad\nShow the finished app in the video"}
        helper={`One per line, up to ${MAX_CRITERIA}. Each draft is checked against these${
          requireCriteria ? " by AI review" : ""
        }.`}
        rows={4}
        {...bind("criteria")}
      />
      {formError ? (
        <p role="alert" className="text-body-sm text-red-600">
          {formError}
        </p>
      ) : null}
    </form>
  );
}
