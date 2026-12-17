"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { CountdownButton } from "@/components/countdown-button";
import { Modal } from "@/components/modal";
import { ModalLoadBoundary } from "@/components/modal-load-boundary";
import { TextAreaField } from "@/components/text-area-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { claimTerms } from "../lib/claim-terms";
import { feedAction, feedTags } from "../lib/feed-status";
import type { FeedOpportunity } from "../lib/types";
import { CompanyAvatar } from "./company-avatar";
import { OpportunityDetails, OpportunitySummary } from "./opportunity-details";

const NOTE_MAX_LENGTH = 200;
const NOTE_FORM_ID = "application-note-form";

type OpportunityModalProps = {
  /** A plain string: it can come from a link, and `opportunities.get` reports a bad one as not found. */
  opportunityId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function Heading({ opportunity }: { opportunity: FeedOpportunity }) {
  // The creator's own progress if there is any, otherwise how to get in.
  const tag = feedTags(opportunity, { withMatch: false }).at(-1);
  return (
    <span className="flex flex-col gap-4">
      <span className="flex items-center gap-2 text-body font-normal">
        <CompanyAvatar name={opportunity.companyName} mediaId={opportunity.companyLogoMediaId} />
        {opportunity.companyName}
      </span>
      <span className="flex flex-wrap items-center gap-3">
        {opportunity.title}
        {tag && (
          <Badge tone="primary" size="md">
            {tag.label}
          </Badge>
        )}
      </span>
    </span>
  );
}

// Unsent notes per opportunity; the Map covers browsers that block sessionStorage.
const noteDrafts = new Map<string, string>();
const noteKey = (id: string) => `application-note:${id}`;

function readNoteDraft(opportunityId: string): string {
  try {
    return sessionStorage.getItem(noteKey(opportunityId)) ?? noteDrafts.get(opportunityId) ?? "";
  } catch {
    return noteDrafts.get(opportunityId) ?? "";
  }
}

function saveNoteDraft(opportunityId: string, note: string) {
  if (note === "") noteDrafts.delete(opportunityId);
  else noteDrafts.set(opportunityId, note);
  try {
    if (note === "") sessionStorage.removeItem(noteKey(opportunityId));
    else sessionStorage.setItem(noteKey(opportunityId), note);
  } catch {
    // The in-memory copy still applies for this page view.
  }
}

/**
 * The note a creator sends with an application. Submitting with an empty note
 * shows the error and focuses the field instead of calling the server.
 */
function ApplicationNote({
  opportunityId,
  onSubmitting,
  onSent,
}: {
  opportunityId: Id<"opportunities">;
  onSubmitting: (submitting: boolean) => void;
  onSent: () => void;
}) {
  const createApplication = useMutation(api.applications.create);
  const [note, setNoteState] = useState(() => readNoteDraft(opportunityId));
  const setNote = (value: string) => {
    setNoteState(value);
    saveNoteDraft(opportunityId, value);
  };
  const [error, setError] = useState<string>();
  const field = useRef<HTMLTextAreaElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (note.trim() === "") {
      setError("Write your application note to submit it");
      field.current?.focus();
      return;
    }
    onSubmitting(true);
    setError(undefined);
    try {
      await createApplication({ opportunityId, note: note.trim() });
      saveNoteDraft(opportunityId, "");
      onSent();
    } catch (caught) {
      setError(
        errorMessage(caught, {
          conflict: "You've already applied to this opportunity.",
          invalid_state: "This opportunity isn't accepting applications anymore.",
          not_found: "This opportunity is no longer available.",
        }),
      );
    } finally {
      onSubmitting(false);
    }
  }

  return (
    <form id={NOTE_FORM_ID} onSubmit={submit} noValidate className="mt-6">
      <TextAreaField
        ref={field}
        label="Application note"
        required
        placeholder="Write a message..."
        maxLength={NOTE_MAX_LENGTH}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
          if (error) setError(undefined);
        }}
        error={error}
        rows={5}
      />
    </form>
  );
}

function Terms({ companyName }: { companyName: string }) {
  return (
    <section className="mt-6 flex flex-col gap-2">
      <h3 className="text-body-sm text-gray-500">Terms &amp; Conditions</h3>
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-body text-gray-950">
        {claimTerms(companyName).map((term) => (
          <li key={term.title}>
            {term.title} {term.body}
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * The pop-up a card opens: the full brief, and the next step for this creator.
 * Applying needs a note; once sent, a confirmation closes itself. Claiming a
 * spot shows the terms first; accepting them takes the spot, then accepts the
 * terms on it. A claim whose terms are still pending reopens on the terms.
 *
 * Callers reuse one pop-up for many cards, so each opportunity gets its own
 * instance: a claim or application still running for one can't change the
 * screen, or the busy state, of the next one opened.
 */
function OpportunityContent({ opportunityId, open, onOpenChange }: OpportunityModalProps) {
  const opportunity = useQuery(api.opportunities.get, open ? { opportunityId } : "skip");
  const [step, setStep] = useState<"details" | "terms" | "sent" | "claimed">("details");
  const [submitting, setSubmitting] = useState(false);
  const [claimError, setClaimError] = useState<string>();
  const claim = useMutation(api.assignments.claim);
  const acceptTerms = useMutation(api.assignments.acceptTerms);
  const declineTerms = useMutation(api.assignments.declineTerms);

  function changeOpen(next: boolean) {
    onOpenChange(next);
    // Reopening starts from the brief again, unless a claim is still running:
    // its result (the confirmation or an error) shows when the pop-up reopens.
    if (!next) {
      if (!submitting) setStep("details");
      setClaimError(undefined);
    }
  }

  if (opportunity === undefined) {
    return (
      <Modal
        open={open}
        onOpenChange={changeOpen}
        title="Loading opportunity…"
        className="sm:max-w-2xl"
      >
        <div aria-busy="true" className="flex flex-col gap-4">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </Modal>
    );
  }
  // Company users and operators get the full document; this pop-up is for creators.
  if (!("companyName" in opportunity)) {
    return (
      <Modal open={open} onOpenChange={changeOpen} title="Only creators can open this view." />
    );
  }

  if (step === "sent") {
    return (
      <Modal
        open={open}
        onOpenChange={changeOpen}
        title="Application successfully sent!"
        titleSize="lg"
        className="sm:max-w-[530px]"
        footer={<CountdownButton className="w-60" onComplete={() => changeOpen(false)} />}
      >
        <p className="text-body text-gray-700">
          Thanks for applying! {opportunity.companyName} has received your application and will be
          in touch with you soon.
        </p>
      </Modal>
    );
  }

  if (step === "claimed") {
    return (
      <Modal
        open={open}
        onOpenChange={changeOpen}
        title="You have 1 new assignment!"
        titleSize="lg"
        className="sm:max-w-[600px]"
        footer={
          <>
            <Button variant="secondary-subtle" onClick={() => changeOpen(false)}>
              Dismiss
            </Button>
            <Button render={<Link href="/assignments" />} nativeButton={false}>
              Go to assignments
            </Button>
          </>
        }
      >
        <p className="text-body text-gray-700">
          Go to your assignments portal to view the video guidelines, information, and start
          filming.
        </p>
      </Modal>
    );
  }

  const pendingTerms =
    opportunity.assignment?.status === "termsPending" ? opportunity.assignment._id : null;
  const onTerms = step === "terms" || pendingTerms !== null;

  async function accept(opportunityId: Id<"opportunities">) {
    setSubmitting(true);
    setClaimError(undefined);
    try {
      const assignmentId = pendingTerms ?? (await claim({ opportunityId }));
      await acceptTerms({ assignmentId });
      setStep("claimed");
    } catch (caught) {
      setClaimError(
        errorMessage(caught, {
          conflict: "You've already claimed a spot on this opportunity.",
          invalid_state: "There are no spots left on this opportunity.",
          not_found: "This opportunity is no longer available.",
        }),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function deny() {
    // A claim waiting on these terms gives its spot back; otherwise nothing was taken.
    if (pendingTerms !== null) {
      setSubmitting(true);
      try {
        await declineTerms({ assignmentId: pendingTerms });
      } catch (caught) {
        setClaimError(errorMessage(caught));
        setSubmitting(false);
        return;
      }
      setSubmitting(false);
    }
    changeOpen(false);
  }

  if (onTerms) {
    const opportunityId = opportunity._id;
    return (
      <Modal
        open={open}
        onOpenChange={changeOpen}
        titleSize="lg"
        title={<Heading opportunity={opportunity} />}
        className="sm:max-w-2xl"
        footer={
          <>
            <Button variant="secondary-subtle" disabled={submitting} onClick={deny}>
              Deny
            </Button>
            <Button disabled={submitting} onClick={() => accept(opportunityId)}>
              {submitting ? "Claiming…" : "Accept terms & conditions"}
            </Button>
          </>
        }
      >
        <OpportunitySummary opportunity={opportunity} />
        <Terms companyName={opportunity.companyName} />
        {claimError && (
          <p role="alert" className="mt-4 text-body-sm text-red-600">
            {claimError}
          </p>
        )}
      </Modal>
    );
  }

  const action = feedAction(opportunity).kind;
  const canApply = action === "apply";
  return (
    <Modal
      open={open}
      onOpenChange={changeOpen}
      titleSize="lg"
      title={<Heading opportunity={opportunity} />}
      className="sm:max-w-2xl"
      footer={
        (canApply || action === "claim") && (
          <>
            <Button variant="secondary-subtle" onClick={() => changeOpen(false)}>
              Cancel
            </Button>
            {canApply ? (
              <Button type="submit" form={NOTE_FORM_ID} disabled={submitting}>
                {submitting ? "Applying…" : "Apply"}
              </Button>
            ) : (
              <Button disabled={submitting} onClick={() => setStep("terms")}>
                Claim spot
              </Button>
            )}
          </>
        )
      }
    >
      <OpportunityDetails opportunity={opportunity} />
      {canApply && (
        <ApplicationNote
          opportunityId={opportunity._id}
          onSubmitting={setSubmitting}
          onSent={() => setStep("sent")}
        />
      )}
    </Modal>
  );
}

/**
 * The creator's pop-up for one opportunity. It reads the opportunity itself, so
 * it opens from a link even when the opportunity isn't on the loaded feed page;
 * one that no longer exists or isn't visible to the creator says so instead.
 */
export function OpportunityModal(props: OpportunityModalProps) {
  return (
    <ModalLoadBoundary
      noun="opportunity"
      itemKey={props.opportunityId}
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <OpportunityContent {...props} />
    </ModalLoadBoundary>
  );
}
