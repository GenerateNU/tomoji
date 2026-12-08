"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  RiCloseLine,
  RiMoreLine,
  RiEyeLine,
  RiPauseCircleLine,
  RiPencilLine,
  RiPlayCircleLine,
  RiStopCircleLine,
} from "@remixicon/react";
import { useMutation } from "convex/react";
import { useEffect, useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { Spinner } from "@/components/spinner";
import { DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { errorMessage, errorReason } from "@/lib/errors";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "./confirm-dialog";
import { withMinimumProcessing } from "@/features/payouts/components/processing-state";
import { PAYMENT_CARD_REQUIRED } from "@/features/payouts/lib/payout-errors";

type Lifecycle = "pause" | "resume" | "close" | "remove" | "publish";

const LIFECYCLE: Record<
  Lifecycle,
  {
    label: string;
    icon: IconComponent;
    destructive?: boolean;
    title: string;
    /** Given the opportunity title, for confirmations that name it. */
    description: string | ((title: string) => string);
    /** The confirm button; without one it reads "Yes". */
    confirmLabel?: string;
    confirmVariant: ComponentProps<typeof Button>["variant"];
    /** Follows the opportunity's title in the confirmation: "… is paused." */
    done: string;
    /**
     * How the result is confirmed. The hi-fi pauses and ends in a modal that
     * shows "Hang on a moment…", then the result, then closes itself; resuming
     * skips the question and confirms with a toast; the rest ask, then toast.
     */
    flow: "status" | "immediate" | "toast";
    /** The result modal's second line. */
    doneDetail?: string;
  }
> = {
  publish: {
    label: "Publish opportunity",
    icon: RiPlayCircleLine,
    title: "Publish this opportunity?",
    description: "It goes live, and creators who match its eligibility can find and apply to it.",
    confirmVariant: "primary",
    done: "is live",
    flow: "toast",
  },
  pause: {
    label: "Pause opportunity",
    icon: RiPauseCircleLine,
    title: "Pause opportunity?",
    description: (title) => `${title} is hidden from creators until you resume it.`,
    confirmLabel: "Pause opportunity",
    confirmVariant: "destructive",
    done: "is paused",
    flow: "status",
    doneDetail: "Resume it anytime.",
  },
  resume: {
    label: "Resume opportunity",
    icon: RiPlayCircleLine,
    title: "Are you sure you want to resume this opportunity?",
    description: "Creators will be able to find and apply to it again.",
    confirmVariant: "primary",
    done: "is live again",
    flow: "immediate",
  },
  close: {
    label: "End opportunity",
    icon: RiStopCircleLine,
    destructive: true,
    title: "End opportunity?",
    description: (title) => `${title} closes for good and can’t be reopened.`,
    confirmLabel: "End opportunity",
    confirmVariant: "destructive",
    done: "has ended",
    flow: "status",
  },
  remove: {
    label: "Cancel opportunity",
    icon: RiCloseLine,
    destructive: true,
    title: "Are you sure you want to cancel this opportunity?",
    description: "The draft and its deliverables are deleted. This can’t be undone.",
    confirmLabel: "Delete draft",
    confirmVariant: "destructive-subtle",
    done: "was deleted",
    flow: "toast",
  },
};

/** What a company can do with an opportunity in each state, as the backend allows it. */
export function availableActions(
  opportunity: Pick<Doc<"opportunities">, "status" | "deadline" | "numFilledSlots">,
  now: number,
): { canEdit: boolean; lifecycle: Lifecycle[] } {
  // Past its deadline a published brief is closing; the backend refuses edits.
  const expired = opportunity.status !== "draft" && opportunity.deadline <= now;
  switch (opportunity.status) {
    case "draft":
      return {
        canEdit: true,
        // Only an untouched draft can be deleted.
        lifecycle: opportunity.numFilledSlots === 0 ? ["publish", "remove"] : ["publish"],
      };
    case "open":
      return { canEdit: !expired, lifecycle: expired ? ["close"] : ["pause", "close"] };
    case "paused":
      return { canEdit: !expired, lifecycle: expired ? ["close"] : ["resume", "close"] };
    default:
      return { canEdit: false, lifecycle: [] };
  }
}

const REASONS: Record<string, string> = {
  payment_method_required: PAYMENT_CARD_REQUIRED,
  campaign_not_open: "Its campaign isn’t live, so it can’t go live yet.",
  campaign_closed: "Its campaign has ended.",
  invalid_deadline: "Its deadline has passed. Edit the deadline first.",
  opportunity_expired: "Its deadline has passed.",
  deliverables_required: "It needs at least one deliverable before it can go live.",
  ai_review_criteria_required: "Every deliverable needs review criteria while AI review is on.",
  opportunity_not_removable: "Only an unused draft can be deleted.",
  opportunity_has_workflow_history:
    "Creators have already engaged with it, so it can’t be deleted.",
};

/** "<title> is paused.", with the title in medium weight as the hi-fi's toasts set it. */
function doneMessage(title: string, done: string) {
  return (
    <>
      <span className="font-medium">{title}</span> {done}.
    </>
  );
}

/** What the lifecycle status modal shows: the wait, then the result. */
type Status = { kind: "processing" } | { kind: "done"; action: Lifecycle };

// The result reads, then the modal closes itself, as in the hi-fi.
const DONE_MS = 2_400;

/**
 * The "…" menu on an opportunity. Inside the opportunity it offers Preview,
 * Edit and the lifecycle changes its status allows; on a card, as in the
 * hi-fi, only Edit and Preview (and deleting an unused draft, which has no
 * other home). Renders nothing when there's nothing to offer.
 */
export function OpportunityActions({
  opportunity,
  now,
  onEdit,
  onPreview,
  placement = "opportunity",
}: {
  opportunity: Pick<
    Doc<"opportunities">,
    "_id" | "title" | "status" | "deadline" | "numFilledSlots"
  >;
  now: number;
  onEdit: (opportunityId: Id<"opportunities">) => void;
  /** Adds "Preview"; the menu then shows even once it has ended. */
  onPreview?: () => void;
  placement?: "opportunity" | "card";
}) {
  const mutations = {
    pause: useMutation(api.opportunities.pause),
    resume: useMutation(api.opportunities.resume),
    close: useMutation(api.opportunities.close),
    remove: useMutation(api.opportunities.remove),
    publish: useMutation(api.opportunities.publish),
  };
  const [confirming, setConfirming] = useState<Lifecycle | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  // Kept while the result modal animates out, so its text doesn't blank.
  const [shown, setShown] = useState<Status | null>(null);
  if (status && status !== shown) setShown(status);

  useEffect(() => {
    if (status?.kind !== "done") return;
    const timer = setTimeout(() => setStatus(null), DONE_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const available = availableActions(opportunity, now);
  const canEdit = available.canEdit;
  const lifecycle =
    placement === "card"
      ? available.lifecycle.filter((action) => action === "remove")
      : available.lifecycle;
  if (!onPreview && !canEdit && lifecycle.length === 0) return null;

  function failure(caught: unknown) {
    const reason = errorReason(caught);
    return (
      (reason && REASONS[reason]) ??
      errorMessage(caught, { not_found: "This opportunity no longer exists." })
    );
  }

  async function run(action: Lifecycle) {
    const { flow, done } = LIFECYCLE[action];
    setPending(true);
    setError(null);
    if (flow === "status") {
      // The question gives way to the wait; a failure brings it back with the reason.
      setConfirming(null);
      setStatus({ kind: "processing" });
    }
    try {
      const work = mutations[action]({ opportunityId: opportunity._id });
      await (flow === "status" ? withMinimumProcessing(work) : work);
      setConfirming(null);
      if (flow === "status") setStatus({ kind: "done", action });
      else toast.success(doneMessage(opportunity.title, done));
    } catch (caught) {
      if (flow === "status") {
        setStatus(null);
        setConfirming(action);
        setError(failure(caught));
      } else if (flow === "immediate") toast.error(failure(caught));
      else setError(failure(caught));
    } finally {
      setPending(false);
    }
  }

  function choose(action: Lifecycle) {
    setError(null);
    if (LIFECYCLE[action].flow === "immediate") void run(action);
    else setConfirming(action);
  }

  const current = confirming === null ? null : LIFECYCLE[confirming];
  const edit = (
    <DropdownMenuItem icon={RiPencilLine} onClick={() => onEdit(opportunity._id)}>
      {placement === "card" ? "Edit" : "Edit opportunity"}
    </DropdownMenuItem>
  );
  const preview = onPreview && (
    <DropdownMenuItem icon={RiEyeLine} onClick={onPreview}>
      Preview
    </DropdownMenuItem>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${opportunity.title}`}
          className={cn(
            "flex size-8 cursor-pointer items-center justify-center rounded-sm text-gray-700 hover:bg-gray-50 data-popup-open:bg-gray-50",
            focusRing,
          )}
        >
          <RiMoreLine {...iconProps} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {/* The hi-fi's card menu leads with Edit; the opportunity's with Preview. */}
          {placement === "card" ? (
            <>
              {canEdit && edit}
              {preview}
            </>
          ) : (
            <>
              {preview}
              {canEdit && edit}
            </>
          )}
          {lifecycle
            .filter((action) => !LIFECYCLE[action].destructive)
            .map((action) => (
              <DropdownMenuItem
                key={action}
                icon={LIFECYCLE[action].icon}
                onClick={() => choose(action)}
              >
                {LIFECYCLE[action].label}
              </DropdownMenuItem>
            ))}
          {lifecycle.some((action) => LIFECYCLE[action].destructive) &&
            (canEdit ||
              onPreview !== undefined ||
              lifecycle.some((action) => !LIFECYCLE[action].destructive)) && (
              <DropdownMenuSeparator />
            )}
          {lifecycle
            .filter((action) => LIFECYCLE[action].destructive)
            .map((action) => (
              <DropdownMenuItem
                key={action}
                variant="destructive"
                icon={LIFECYCLE[action].icon}
                onClick={() => choose(action)}
              >
                {LIFECYCLE[action].label}
              </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {current && confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          title={current.title}
          description={
            typeof current.description === "function"
              ? current.description(opportunity.title)
              : current.description
          }
          confirmLabel={current.confirmLabel}
          confirmVariant={current.confirmVariant}
          cancelVariant="secondary-subtle"
          className="sm:max-w-104"
          pending={pending}
          error={error}
          onConfirm={() => run(confirming)}
        />
      )}
      <LifecycleStatus
        open={status !== null}
        status={shown}
        title={opportunity.title}
        onClose={() => setStatus(null)}
      />
    </>
  );
}

/**
 * The hi-fi's small centered modal for pausing and ending: "Hang on a
 * moment…" while it saves, then the result until it closes itself. The wait
 * can't be dismissed; the result can, by Escape or the backdrop.
 */
function LifecycleStatus({
  open,
  status,
  title,
  onClose,
}: {
  open: boolean;
  status: Status | null;
  title: string;
  onClose: () => void;
}) {
  const done = status?.kind === "done" ? LIFECYCLE[status.action] : null;
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && status?.kind === "done") onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex min-h-29 max-w-102 flex-col items-center justify-center gap-3 p-8 text-center"
      >
        {done ? (
          <div className="flex flex-col gap-1.5">
            <DialogPrimitive.Title className="text-heading-sm font-medium text-balance text-gray-950">
              {title} {done.done}.
            </DialogPrimitive.Title>
            {done.doneDetail && (
              <DialogPrimitive.Description className="text-body text-gray-700">
                {done.doneDetail}
              </DialogPrimitive.Description>
            )}
          </div>
        ) : (
          <>
            <Spinner size={24} label="Saving" />
            <DialogPrimitive.Title className="text-heading-sm font-medium text-gray-950">
              Hang on a moment…
            </DialogPrimitive.Title>
          </>
        )}
      </DialogContent>
    </DialogPrimitive.Root>
  );
}
