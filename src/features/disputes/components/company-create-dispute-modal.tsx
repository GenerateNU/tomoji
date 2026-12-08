"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Modal } from "@/components/modal";
import { SelectField } from "@/components/select-field";
import { TextAreaField } from "@/components/text-area-field";
import { TextField } from "@/components/text-field";
import { Button } from "@/components/ui/button";
import {
  ModalMessage,
  ProcessingState,
  withMinimumProcessing,
} from "@/features/payouts/components/processing-state";
import { shortName } from "@/features/payouts/lib/payout-format";
import { errorCode, errorMessage } from "@/lib/errors";
import { createMediaUpload } from "@/lib/media-upload";
import { CreatorPicker, type CreatorOption } from "./creator-picker";
import { EvidenceField } from "./evidence-field";
import { Reveal } from "./reveal";

// The title is saved as `customReason` (backend max 200). The description cap
// follows the design; the backend allows 5000.
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 1000;
// How long "Dispute opened for …" shows before the toast takes over.
const CONFIRMATION_MS = 2500;

type Errors = Partial<
  Record<"creator" | "assignment" | "title" | "description" | "evidence", string>
>;

type Upload = ReturnType<typeof createMediaUpload>;

export type CompanyCreatedDispute = { disputeId: Id<"disputes">; creatorName: string };

/**
 * The company's Create a Dispute: pick a creator, then (only when they have
 * more than one) the assignment it's about, a title, a description, and
 * optional evidence. Submitting shows the processing state, then a short
 * "Dispute opened for …" confirmation, then `onCreated` for the toast.
 */
export function CompanyCreateDisputeModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (created: CompanyCreatedDispute) => void;
}) {
  return open ? <CreateDisputeForm onClose={onClose} onCreated={onCreated} /> : null;
}

function CreateDisputeForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (created: CompanyCreatedDispute) => void;
}) {
  const create = useMutation(api.disputes.create);
  const requestUpload = useAction(api.media.requestUpload);
  const completeUpload = useAction(api.media.completeUpload);
  const [creator, setCreator] = useState<CreatorOption | null>(null);
  const [pickedAssignment, setPickedAssignment] = useState<Id<"assignments"> | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState<File[]>([]);
  // Reused on retry so finished transfers aren't sent again. Uploads are bound
  // to an assignment, so a new pick starts over.
  const uploads = useRef(new Map<File, { assignmentId: string; upload: Upload }>());
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<CompanyCreatedDispute | null>(null);

  // The picked creator's assignments with this company.
  const results = useQuery(
    api.assignments.searchForCompany,
    creator === null ? "skip" : { creatorName: creator.creatorName },
  );
  const assignments = results?.filter((option) => option.creatorId === creator?.creatorId);
  // One assignment needs no question.
  const assignmentId = assignments?.length === 1 ? assignments[0]!.assignmentId : pickedAssignment;
  // The last list that needed a choice stays rendered while the field slides shut.
  const [choices, setChoices] = useState<NonNullable<typeof assignments>>([]);
  const choiceKey = (list: { assignmentId: string }[]) =>
    list.map((option) => option.assignmentId).join();
  const needsChoice = assignments !== undefined && assignments.length > 1;
  if (needsChoice && choiceKey(assignments) !== choiceKey(choices)) setChoices(assignments);

  // The latest callback, so live updates re-rendering the page don't restart the timer.
  const onCreatedRef = useRef(onCreated);
  useEffect(() => {
    onCreatedRef.current = onCreated;
  });
  useEffect(() => {
    if (opened === null) return;
    const timer = setTimeout(() => onCreatedRef.current(opened), CONFIRMATION_MS);
    return () => clearTimeout(timer);
  }, [opened]);

  function clearError(field: keyof Errors) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function uploadFor(file: File, forAssignment: Id<"assignments">) {
    const cached = uploads.current.get(file);
    if (cached?.assignmentId === forAssignment) return cached.upload;
    const upload = createMediaUpload(
      file,
      { kind: "dispute-evidence", assignmentId: forAssignment, timeoutMs: 60_000 },
      { requestUpload, completeUpload },
    );
    uploads.current.set(file, { assignmentId: forAssignment, upload });
    return upload;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const next: Errors = {};
    if (creator === null) next.creator = "Choose the creator this dispute is about";
    else if (assignmentId === null) next.assignment = "Choose the assignment this dispute is about";
    if (!title.trim()) next.title = "Add a title for your dispute";
    if (!description.trim()) next.description = "Describe what's wrong";
    setErrors(next);
    if (creator === null || assignmentId === null || Object.values(next).some(Boolean)) return;

    setFormError(null);
    setBusy(true);
    try {
      const disputeId = await withMinimumProcessing(
        (async () => {
          let evidenceMediaIds;
          if (evidence.length > 0) {
            try {
              evidenceMediaIds = await Promise.all(
                evidence.map((file) => uploadFor(file, assignmentId).save()),
              );
            } catch (caught) {
              throw new UploadFailed(caught);
            }
          }
          return await create({
            assignmentId,
            // Free-form titles are filed as reason "other".
            reason: "other",
            customReason: title.trim(),
            description: description.trim(),
            evidenceMediaIds,
          });
        })(),
      );
      setBusy(false);
      setOpened({ disputeId, creatorName: creator.creatorName });
    } catch (caught) {
      setBusy(false);
      setFormError(
        caught instanceof UploadFailed
          ? errorCode(caught.cause)
            ? errorMessage(caught.cause, {
                invalid_state: "One of your files couldn't be uploaded.",
              })
            : "We couldn't upload your evidence. Check your connection and try again."
          : errorMessage(caught, {
              forbidden: "Only a company admin can open a dispute.",
              not_found: "We couldn't find that assignment. Choose the creator again.",
            }),
      );
    }
  }

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (next || busy) return;
        // Closing the confirmation moves on straight away.
        if (opened !== null) onCreated(opened);
        else onClose();
      }}
      title={
        opened ? (
          <span className="sr-only">Dispute opened</span>
        ) : busy ? (
          <span className="sr-only">Opening dispute</span>
        ) : (
          "Create a Dispute"
        )
      }
      titleSize={opened || busy ? "sm" : "lg"}
      // One width throughout, so submitting doesn't resize the modal.
      className="sm:max-w-[44rem]"
    >
      {opened ? (
        <ModalMessage
          role="status"
          title={`Dispute opened for ${confirmationName(opened.creatorName)}`}
          description="Their payments are on hold until it's resolved."
        />
      ) : busy ? (
        <ProcessingState label="Opening dispute" />
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-4">
            <CreatorPicker
              value={creator}
              onValueChange={(value) => {
                setCreator(value);
                setPickedAssignment(null);
                clearError("creator");
                clearError("assignment");
              }}
              error={errors.creator}
            />
            {/* Slides open instead of popping in, so the modal grows smoothly. */}
            <Reveal show={needsChoice}>
              {choices.length > 1 && (
                <SelectField
                  label="Assignment"
                  required
                  placeholder="Choose an assignment"
                  options={choices.map((option) => ({
                    value: option.assignmentId,
                    label: option.opportunityTitle,
                  }))}
                  value={pickedAssignment}
                  onValueChange={(value) => {
                    setPickedAssignment(value as Id<"assignments"> | null);
                    clearError("assignment");
                  }}
                  helper={`${choices[0]?.creatorName} has ${choices.length} assignments with you.`}
                  error={errors.assignment}
                />
              )}
            </Reveal>
            <TextField
              label="Title"
              required
              placeholder="Create a title for your dispute"
              maxLength={TITLE_MAX}
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                clearError("title");
              }}
              error={errors.title}
            />
            <TextAreaField
              label="Describe your dispute"
              required
              placeholder="Let us know what issues you're facing and explain any evidence you're providing..."
              maxLength={DESCRIPTION_MAX}
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
                clearError("description");
              }}
              error={errors.description}
            />
            <EvidenceField
              required={false}
              files={evidence}
              onFilesChange={(files) => {
                setEvidence(files);
                clearError("evidence");
              }}
              onReject={(message) => setErrors((current) => ({ ...current, evidence: message }))}
              error={errors.evidence}
            />
          </div>
          {formError && (
            <p role="alert" className="text-body-sm text-red-700">
              {formError}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <Button type="button" variant="secondary-subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Submit dispute</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

/** "Linda A." from "Linda Alvarez", as the Pay out confirmation names creators. */
function confirmationName(name: string): string {
  const [first = name, ...rest] = name.split(" ");
  return shortName(first, rest.join(" "));
}

/** Marks a failure while uploading evidence, so it gets the upload wording. */
class UploadFailed extends Error {
  constructor(readonly cause: unknown) {
    super("Evidence upload failed");
  }
}
