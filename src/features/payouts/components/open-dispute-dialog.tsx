"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/modal";
import { TextAreaField } from "@/components/text-area-field";
import { Button } from "@/components/ui/button";
import { EvidenceField } from "@/features/disputes/components/evidence-field";
import { errorCode, errorMessage } from "@/lib/errors";
import { createMediaUpload } from "@/lib/media-upload";
import { cn } from "@/lib/utils";
import { formatCurrency, shortName, type CompanyPayout } from "../lib/payout-format";
import { useCreatorName } from "./payout-details";
import { ModalMessage, ProcessingState, withMinimumProcessing } from "./processing-state";

const DESCRIPTION_MAX = 1000;
// How long "Dispute opened" shows before moving on to Held payments.
const CONFIRMATION_MS = 2500;

/**
 * The confirmation behind the row menu's Open dispute. A dispute holds every
 * payment on the assignment until it's resolved, and the backend needs the
 * company's reason, so this asks for one, plus optional evidence files,
 * uploaded first and attached. The dispute's title says which
 * earnings it's about. Cancel closes it; opening shows the processing state,
 * then a short "Dispute opened for …" confirmation, then `onOpened`.
 */
export function OpenDisputeDialog({
  payout,
  onCancel,
  onOpened,
}: {
  payout: CompanyPayout | null;
  onCancel: () => void;
  /** With the new dispute and the creator's full name, for the "submitted" toast. */
  onOpened: (dispute: { disputeId: Id<"disputes">; creatorName: string }) => void;
}) {
  return payout === null ? null : (
    <DisputeForm key={payout._id} payout={payout} onCancel={onCancel} onOpened={onOpened} />
  );
}

function DisputeForm({
  payout,
  onCancel,
  onOpened,
}: {
  payout: CompanyPayout;
  onCancel: () => void;
  onOpened: (dispute: { disputeId: Id<"disputes">; creatorName: string }) => void;
}) {
  const createDispute = useMutation(api.disputes.create);
  const requestUpload = useAction(api.media.requestUpload);
  const completeUpload = useAction(api.media.completeUpload);
  const fullName = useCreatorName(payout.creatorId);
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState<File[]>([]);
  // Reused on retry so finished transfers aren't sent again.
  const uploads = useRef(new Map<File, ReturnType<typeof createMediaUpload>>());
  const [busy, setBusy] = useState(false);
  // After the dispute opens, a short confirmation shows before moving on.
  const [openedId, setOpenedId] = useState<Id<"disputes"> | null>(null);
  const opened = openedId !== null;
  // The latest callback, so live updates re-rendering the page don't restart the timer.
  const onOpenedRef = useRef(onOpened);
  useEffect(() => {
    onOpenedRef.current = onOpened;
  });
  useEffect(() => {
    if (openedId === null) return;
    const timer = setTimeout(() => onOpenedRef.current(finish(openedId)), CONFIRMATION_MS);
    return () => clearTimeout(timer);
    // `finish` reads the creator's name, which is settled by now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openedId]);
  const [errors, setErrors] = useState<{ description?: string; evidence?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  // While a file is open full screen, the modal steps aside so only the file shows.
  const [viewerOpen, setViewerOpen] = useState(false);
  const amount = formatCurrency(payout.amount, payout.currency);
  const creatorName = fullName === undefined ? "this creator" : nameForConfirmation(fullName);

  /** What the page needs once the confirmation closes. */
  function finish(disputeId: Id<"disputes">) {
    return { disputeId, creatorName: fullName ?? "the creator" };
  }

  function uploadFor(file: File) {
    let upload = uploads.current.get(file);
    if (upload === undefined) {
      upload = createMediaUpload(
        file,
        { kind: "dispute-evidence", assignmentId: payout.assignmentId, timeoutMs: 60_000 },
        { requestUpload, completeUpload },
      );
      uploads.current.set(file, upload);
    }
    return upload;
  }

  async function onOpen() {
    const text = description.trim();
    const next = {
      description: text === "" ? "Say what's wrong with these earnings." : undefined,
    };
    setErrors(next);
    if (next.description) return;
    setBusy(true);
    setFormError(null);
    try {
      const disputeId = await withMinimumProcessing(
        (async () => {
          // Evidence is optional; files that were added upload first.
          let evidenceMediaIds;
          try {
            evidenceMediaIds =
              evidence.length === 0
                ? undefined
                : await Promise.all(evidence.map((file) => uploadFor(file).save()));
          } catch (caught) {
            throw new UploadFailed(caught);
          }
          return await createDispute({
            assignmentId: payout.assignmentId,
            postId: payout.postId,
            reason: "other",
            customReason: `Disputed weekly earnings of ${amount}`,
            description: text,
            evidenceMediaIds,
          });
        })(),
      );
      setBusy(false);
      setOpenedId(disputeId);
    } catch (caught) {
      setBusy(false);
      setFormError(
        caught instanceof UploadFailed
          ? errorCode(caught.cause)
            ? errorMessage(caught.cause, {
                invalid_state: "One of your files couldn't be uploaded.",
              })
            : "We couldn't upload your evidence. Check your connection and try again."
          : errorMessage(caught, { forbidden: "Only a company admin can open a dispute." }),
      );
    }
  }

  return (
    <Modal
      open
      onOpenChange={(next) => {
        if (next || busy) return;
        // Closing the confirmation moves on straight away.
        if (openedId !== null) onOpened(finish(openedId));
        else onCancel();
      }}
      title={
        opened ? (
          <span className="sr-only">Dispute opened</span>
        ) : busy ? (
          <span className="sr-only">Opening dispute</span>
        ) : (
          "Open a dispute?"
        )
      }
      className={cn("sm:max-w-[34rem]", viewerOpen && "invisible")}
      footer={
        busy || opened ? undefined : (
          <>
            <Button variant="secondary-subtle" disabled={busy} onClick={() => onCancel()}>
              Cancel
            </Button>
            <Button
              className="bg-red-600 text-white"
              disabled={busy}
              aria-busy={busy}
              onClick={() => void onOpen()}
            >
              Open dispute
            </Button>
          </>
        )
      }
    >
      {opened ? (
        <ModalMessage
          role="status"
          title={`Dispute opened for ${creatorName}`}
          description="Their payments are on hold until it's resolved."
        />
      ) : busy ? (
        <ProcessingState label="Opening dispute" />
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-body text-gray-600">
            {amount} for {creatorName} won&apos;t be paid while the dispute is open.
          </p>
          <TextAreaField
            label="What's wrong with these earnings?"
            value={description}
            maxLength={DESCRIPTION_MAX}
            onChange={(event) => {
              setDescription(event.target.value);
              setErrors((current) => ({ ...current, description: undefined }));
            }}
            error={errors.description}
          />
          <EvidenceField
            appearance="button"
            required={false}
            onViewerChange={setViewerOpen}
            files={evidence}
            onFilesChange={(files) => {
              setEvidence(files);
              setErrors((current) => ({ ...current, evidence: undefined }));
            }}
            onReject={(message) => setErrors((current) => ({ ...current, evidence: message }))}
            error={errors.evidence}
          />
          {formError && (
            <p role="alert" className="text-body-sm text-red-700">
              {formError}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

/** "Abby S." from "Abby Stevenson". */
function nameForConfirmation(name: string): string {
  const [first = name, ...rest] = name.split(" ");
  return shortName(first, rest.join(" "));
}

/** Marks a failure while uploading evidence, so it gets the upload wording. */
class UploadFailed extends Error {
  constructor(readonly cause: unknown) {
    super("Evidence upload failed");
  }
}
