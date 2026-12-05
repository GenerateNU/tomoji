"use client";

import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import {
  RiCloseCircleLine,
  RiDeleteBinLine,
  RiMoreFill,
  RiPauseCircleLine,
  RiPencilLine,
  RiPlayCircleLine,
} from "@remixicon/react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useNow } from "@/hooks/use-now";
import { errorMessage, errorReason } from "@/lib/errors";
import {
  campaignFormValues,
  parseCampaignForm,
  type CampaignFormValues,
} from "../lib/campaign-form";
import { CampaignFields } from "./campaign-fields";

type Action = "edit" | "pause" | "resume" | "publish" | "end" | "cancel";

/** What each confirmation says and which backend change it makes. */
const CONFIRMATIONS = {
  pause: {
    question: "pause",
    detail:
      "This will pause all of its open opportunities. Applications and assignments stay as they are.",
    destructive: false,
  },
  resume: {
    question: "resume",
    detail: "Creators can see it again. Opportunities you paused one by one stay paused.",
    destructive: false,
  },
  publish: {
    question: "launch",
    detail: "Creators can see its open opportunities once it's live.",
    destructive: false,
  },
  cancel: {
    question: "delete",
    detail: "This removes the draft. It can't be undone.",
    destructive: true,
  },
} as const;

function closeDateLabel(timestamp: number) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeStyle: "long",
  }).format(timestamp);
}

const UNKNOWN_VERIFICATION_MESSAGE =
  "We couldn't confirm when all posts were first verified. Contact support before ending this campaign.";

function EndCampaignModal({
  campaign,
  onClose,
}: {
  campaign: Doc<"campaigns">;
  onClose: () => void;
}) {
  const close = useMutation(api.campaigns.close);
  const eligibility = useQuery(api.campaigns.closeEligibility, { campaignId: campaign._id });
  const now = useNow(1_000);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A mutation can observe a newer verification before the query subscription catches up.
  const [rejectedCloseAt, setRejectedCloseAt] = useState<number | null>(null);
  const [verificationUnknown, setVerificationUnknown] = useState(false);
  const closeAvailableAt =
    eligibility?.closeAvailableAt == null
      ? rejectedCloseAt
      : Math.max(eligibility.closeAvailableAt, rejectedCloseAt ?? 0);
  const hasUnknownVerificationTime = verificationUnknown || eligibility?.hasUnknownVerificationTime;
  const blocked =
    eligibility === undefined ||
    hasUnknownVerificationTime ||
    (closeAvailableAt !== null && now < closeAvailableAt);

  async function confirm() {
    if (pending || blocked) return;
    setPending(true);
    setError(null);
    try {
      await close({ campaignId: campaign._id });
      onClose();
    } catch (caught) {
      const reason = errorReason(caught);
      if (reason === "campaign_verification_time_unknown") {
        setVerificationUnknown(true);
        setError(UNKNOWN_VERIFICATION_MESSAGE);
      } else if (reason === "campaign_close_too_early") {
        const data: unknown = caught instanceof ConvexError ? caught.data : null;
        const deadline =
          data && typeof data === "object" && "closeAvailableAt" in data
            ? data.closeAvailableAt
            : null;
        if (typeof deadline === "number" && Number.isFinite(deadline)) {
          setRejectedCloseAt(deadline);
          setError(
            `A post was verified more recently. You can end this campaign on ${closeDateLabel(deadline)}.`,
          );
        } else {
          setError(
            "A post was verified more recently. Reopen this dialog to check when the campaign can end.",
          );
          setVerificationUnknown(true);
        }
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      open
      onOpenChange={(open) => !open && !pending && onClose()}
      title={`Are you sure you want to end the campaign for ${campaign.title}?`}
      className="sm:max-w-md"
      footer={
        <>
          <Button variant="secondary-ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive-subtle" onClick={confirm} disabled={pending || blocked}>
            {pending ? "Working…" : "Yes"}
          </Button>
        </>
      }
    >
      <p className="text-body-sm text-gray-500">
        This closes the campaign for good. Existing assignments keep their terms.
      </p>
      <div role="status" className="mt-3 text-body-sm text-gray-700">
        {eligibility === undefined ? (
          "Checking when this campaign can end…"
        ) : hasUnknownVerificationTime ? (
          error ? null : (
            UNKNOWN_VERIFICATION_MESSAGE
          )
        ) : closeAvailableAt !== null ? (
          <>
            This campaign can end 32 days after its latest post was first verified. Earliest end:{" "}
            <time dateTime={new Date(closeAvailableAt).toISOString()}>
              {closeDateLabel(closeAvailableAt)}
            </time>
            .
          </>
        ) : null}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-body-sm text-red-600">
          {error}
        </p>
      )}
    </Modal>
  );
}

function EditCampaignModal({
  campaign,
  open,
  onOpenChange,
}: {
  campaign: Doc<"campaigns">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useMutation(api.campaigns.update);
  const [values, setValues] = useState<CampaignFormValues>(() => campaignFormValues(campaign));
  const [errors, setErrors] = useState<Partial<Record<keyof CampaignFormValues, string>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const parsed = parseCampaignForm(values);
    if (parsed.errors) {
      setErrors(parsed.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    setError(null);
    try {
      await update({ campaignId: campaign._id, ...parsed.input });
      onOpenChange(false);
    } catch (caught) {
      setError(
        errorMessage(caught, {
          invalid_state: "This campaign can't be edited right now. Refresh and try again.",
          forbidden: "Only company admins can edit campaigns.",
        }),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span className="flex flex-col gap-1">
          Edit Campaign
          <span className="text-body-sm font-normal text-gray-500">{campaign.title}</span>
        </span>
      }
      className="sm:max-w-2xl"
      footer={
        <>
          <Button variant="secondary-ghost" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </>
      }
    >
      <CampaignFields
        values={values}
        errors={errors}
        onChange={(changes) => setValues((current) => ({ ...current, ...changes }))}
      />
      {error && (
        <p role="alert" className="mt-4 text-body-sm text-red-600">
          {error}
        </p>
      )}
    </Modal>
  );
}

/**
 * The "…" menu on a campaign card: edit, and the status changes the campaign's
 * status allows. Each status change asks for confirmation first. Editing and
 * deleting a draft are admin-only, like their backend routes.
 */
export function CampaignActions({
  campaign,
  isAdmin,
}: {
  campaign: Doc<"campaigns">;
  isAdmin: boolean;
}) {
  const pause = useMutation(api.campaigns.pause);
  const resume = useMutation(api.campaigns.resume);
  const publish = useMutation(api.campaigns.publish);
  const remove = useMutation(api.campaigns.remove);
  const [action, setAction] = useState<Action | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (campaign.status === "closed") return null;
  const confirming =
    action !== null && action !== "edit" && action !== "end" ? CONFIRMATIONS[action] : null;

  async function confirm() {
    if (action === null || action === "edit" || action === "end") return;
    setPending(true);
    setError(null);
    const campaignId = campaign._id;
    try {
      if (action === "pause") await pause({ campaignId });
      if (action === "resume") await resume({ campaignId });
      if (action === "publish") await publish({ campaignId });
      if (action === "cancel") await remove({ campaignId });
      setAction(null);
    } catch (caught) {
      setError(
        errorMessage(caught, {
          invalid_state:
            action === "cancel"
              ? "Only drafts without opportunities can be deleted."
              : "This campaign can't change right now. Check its dates and try again.",
        }),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="secondary-ghost"
              size="icon-sm"
              aria-label={`Actions for ${campaign.title}`}
            />
          }
        >
          <RiMoreFill aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {isAdmin && (
            <DropdownMenuItem icon={RiPencilLine} onClick={() => setAction("edit")}>
              Edit Campaign
            </DropdownMenuItem>
          )}
          {campaign.status === "open" && (
            <DropdownMenuItem icon={RiPauseCircleLine} onClick={() => setAction("pause")}>
              Pause Campaign
            </DropdownMenuItem>
          )}
          {campaign.status === "paused" && (
            <DropdownMenuItem icon={RiPlayCircleLine} onClick={() => setAction("resume")}>
              Resume Campaign
            </DropdownMenuItem>
          )}
          {campaign.status === "draft" && (
            <DropdownMenuItem icon={RiPlayCircleLine} onClick={() => setAction("publish")}>
              Launch Campaign
            </DropdownMenuItem>
          )}
          {(campaign.status !== "draft" || isAdmin) && <DropdownMenuSeparator />}
          {campaign.status !== "draft" ? (
            <DropdownMenuItem
              variant="destructive"
              icon={RiCloseCircleLine}
              onClick={() => setAction("end")}
            >
              End Campaign
            </DropdownMenuItem>
          ) : (
            isAdmin && (
              <DropdownMenuItem
                variant="destructive"
                icon={RiDeleteBinLine}
                onClick={() => setAction("cancel")}
              >
                Delete Draft
              </DropdownMenuItem>
            )
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {action === "edit" && (
        <EditCampaignModal
          campaign={campaign}
          open
          onOpenChange={(open) => !open && setAction(null)}
        />
      )}
      {action === "end" && <EndCampaignModal campaign={campaign} onClose={() => setAction(null)} />}
      {confirming && (
        <Modal
          open
          onOpenChange={(open) => {
            if (!open && !pending) {
              setAction(null);
              setError(null);
            }
          }}
          title={`Are you sure you want to ${confirming.question} the campaign for ${campaign.title}?`}
          className="sm:max-w-md"
          footer={
            <>
              <Button variant="secondary-ghost" onClick={() => setAction(null)} disabled={pending}>
                Cancel
              </Button>
              <Button
                variant={confirming.destructive ? "destructive-subtle" : "secondary"}
                onClick={confirm}
                disabled={pending}
              >
                {pending ? "Working…" : "Yes"}
              </Button>
            </>
          }
        >
          <p className="text-body-sm text-gray-500">{confirming.detail}</p>
          {error && (
            <p role="alert" className="mt-3 text-body-sm text-red-600">
              {error}
            </p>
          )}
        </Modal>
      )}
    </>
  );
}
