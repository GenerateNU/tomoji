"use client";

import { api } from "@convex/_generated/api";
import type { AcceptedOffer, ApplicationDetail } from "@convex/models/applications";
// Uncached on purpose: the cache would keep a failed read subscribed, so the
// boundary's Try again would only show the same error. Nothing else reads this
// query with these args through the cache, so remounting re-runs it.
// eslint-disable-next-line no-restricted-imports
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Modal } from "@/components/modal";
import { ModalLoadBoundary } from "@/components/modal-load-boundary";
import { CompanyAvatar, getInitials } from "@/components/ui/avatar";
import { Tag } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useCompanyLogo } from "@/hooks/use-company-logo";
import { useOfferClock } from "../hooks/use-offer-clock";
import { formatOfferDeadline } from "../lib/format";
import { applicationOutcomeTag } from "../lib/application-status";
import { offerStatusTag, offerTiming } from "../lib/offer";
import { OfferAcceptedModal } from "./offer-accepted-modal";
import { OfferDetails } from "./offer-details";
import { OfferFooter } from "./offer-footer";
import { OfferTerms } from "./offer-terms";

type ApplicationModalProps = {
  /**
   * The application to show; kept after closing so the dialog doesn't change as it leaves.
   * A plain string: it can come from a link, and `getMineDetail` reports a bad one as not found.
   */
  applicationId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus?: ComponentProps<typeof Modal>["finalFocus"];
  /** Called with the application's status once it loads and whenever it changes. */
  onStatus?: (status: ApplicationDetail["status"]) => void;
};

const OVERLAY = "backdrop-blur-xs";

function CompanyEyebrow({ detail }: { detail: ApplicationDetail }) {
  const logo = useCompanyLogo(detail.companyLogoMediaId);
  const name = detail.opportunity.companyName;
  return (
    <span className="flex min-w-0 items-center gap-2 text-body text-gray-950">
      <CompanyAvatar size={32} src={logo.url} initials={name ? getInitials(name) : undefined} />
      <span className="min-w-0 truncate">{name || "Unknown company"}</span>
    </span>
  );
}

function OfferContent({
  applicationId,
  open,
  onOpenChange,
  finalFocus,
  onAccepted,
  onStatus,
}: ApplicationModalProps & {
  applicationId: string;
  /** Called with the new assignment details once the offer has been accepted. */
  onAccepted: (result: AcceptedOffer) => void;
}) {
  const detail = useQuery(api.applications.getMineDetail, open ? { applicationId } : "skip");
  const status = detail?.status;
  useEffect(() => {
    if (status !== undefined) onStatus?.(status);
  }, [status, onStatus]);
  // Offers are timed to the minute, and to the second once urgent.
  const now = useOfferClock(detail?.status, detail?.offerExpiresAt);
  const [step, setStep] = useState<"offer" | "terms">("offer");
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setStep("offer");
  }
  const termsHeading = useRef<HTMLHeadingElement>(null);
  const timing = detail ? offerTiming(detail.status, detail.offerExpiresAt, now) : "none";
  const view =
    step === "terms" && detail?.termsRequired && (timing === "live" || timing === "urgent")
      ? "terms"
      : "offer";
  useEffect(() => {
    if (view === "terms") termsHeading.current?.focus();
  }, [view]);
  const common = {
    open,
    onOpenChange,
    finalFocus,
    overlayClassName: OVERLAY,
    // The reject confirmation opens as a nested dialog; per Figma it replaces the
    // offer on screen, so hide this popup (keeping its state) while it's open.
    className: "data-[nested-dialog-open]:invisible",
    titleSize: "lg",
  } as const;

  if (detail === undefined) {
    return (
      <Modal
        {...common}
        title={
          <>
            <span className="sr-only">Loading application…</span>
            <Skeleton className="h-8 w-64 max-w-full" />
          </>
        }
      >
        <div aria-hidden className="flex flex-col gap-4">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="mt-4 h-24 w-full" />
        </div>
      </Modal>
    );
  }

  const tag = offerStatusTag(detail.status, detail.offerExpiresAt, now);
  // Opened from the feed or a notification there's no table beside it, so the
  // header says when an application went nowhere.
  const outcome = applicationOutcomeTag(detail.status);
  return (
    <Modal
      {...common}
      title={detail.opportunity.title}
      eyebrow={<CompanyEyebrow detail={detail} />}
      titleAddon={
        <>
          <Tag size="md" tone="primary">
            Applied
          </Tag>
          {outcome && (
            <Tag size="md" tone={outcome.tone}>
              {outcome.label}
            </Tag>
          )}
          {tag && (
            <Tag size="md" tone={tag.tone}>
              {tag.countdown ? (
                <span
                  role="timer"
                  className="tabular-nums"
                  aria-label={`Offer expires ${formatOfferDeadline(detail.offerExpiresAt ?? now, { withTime: true })}`}
                  title={`Expires ${formatOfferDeadline(detail.offerExpiresAt ?? now, { withTime: true })}`}
                >
                  {tag.label}
                </span>
              ) : (
                tag.label
              )}
            </Tag>
          )}
        </>
      }
      footer={
        timing !== "accepted" &&
        timing !== "expired" && (
          <OfferFooter
            detail={detail}
            now={now}
            view={view}
            onReviewTerms={() => setStep("terms")}
            onAccepted={onAccepted}
          />
        )
      }
    >
      {view === "terms" ? (
        <OfferTerms detail={detail} now={now} headingRef={termsHeading} />
      ) : (
        <OfferDetails detail={detail} now={now} />
      )}
    </Modal>
  );
}

/**
 * The dialog for one of the creator's applications, in any status: the brief,
 * when they applied and the note they sent. On an offer it also shows the
 * deadline and Accept/Deny, and, when the
 * opportunity has a review policy, a terms step; accepting those terms accepts
 * the offer. Deny declines it. An urgent offer shows a live countdown. It reads
 * the offer itself, so it updates live when the offer is accepted, expires, or
 * the opportunity changes. Accepting swaps it for the "new assignment"
 * confirmation, which leads to the assignments page. Opening it is up to the
 * caller.
 */
export function ApplicationModal({
  applicationId,
  open,
  onOpenChange,
  finalFocus,
  onStatus,
}: ApplicationModalProps) {
  // The confirmation's count is kept apart from `acceptedOpen`, so its content
  // doesn't change as it closes.
  const [accepted, setAccepted] = useState<{ deliverableCount: number } | null>(null);
  const [acceptedOpen, setAcceptedOpen] = useState(false);
  const router = useRouter();
  if (applicationId === null) return null;
  return (
    <>
      <ModalLoadBoundary
        noun="application"
        itemKey={applicationId}
        open={open}
        onOpenChange={onOpenChange}
        finalFocus={finalFocus}
        overlayClassName={OVERLAY}
      >
        <OfferContent
          applicationId={applicationId}
          open={open}
          onOpenChange={onOpenChange}
          finalFocus={finalFocus}
          onAccepted={({ deliverableCount }) => {
            onOpenChange(false);
            setAccepted({ deliverableCount });
            setAcceptedOpen(true);
          }}
          onStatus={onStatus}
        />
      </ModalLoadBoundary>
      {/* Outside the boundary, so it stays up even if the application then fails to read. */}
      <OfferAcceptedModal
        open={acceptedOpen}
        deliverableCount={accepted?.deliverableCount ?? 1}
        onDismiss={() => setAcceptedOpen(false)}
        onGoToAssignments={() => {
          setAcceptedOpen(false);
          router.push("/assignments");
        }}
        finalFocus={finalFocus}
      />
    </>
  );
}
