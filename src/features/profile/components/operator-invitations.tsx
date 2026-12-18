"use client";

import { useId, useState } from "react";
import { RiMailAddLine } from "@remixicon/react";
import { useAction } from "convex/react";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import type { InviteDirectoryRow } from "@convex/models/invites";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tag } from "@/components/ui/badge";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import { InviteModal } from "@/features/operator/components/invite-modal";
import { revokeError } from "@/features/settings/lib/settings-errors";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTime } from "@/lib/relative-time";

const PAGE_SIZE = 50;

/** The kinds an operator can send. "company" is not one: it also creates a
 *  WorkOS organization, so it belongs on the Companies page, not here. */
const KINDS = [
  {
    id: "creator",
    label: "Creators",
    invite: "Invite creator",
    empty: "No creator invitations are pending.",
  },
  {
    id: "companyUser",
    label: "Company users",
    invite: "Invite company user",
    empty: "No company user invitations are pending.",
  },
  {
    id: "operator",
    label: "Operators",
    invite: "Invite operator",
    empty: "No operator invitations are pending.",
  },
] as const;

type Kind = (typeof KINDS)[number]["id"];

/** Outstanding invitations across the platform, with a way to cancel one. */
export function OperatorInvitations() {
  const headingId = useId();
  const now = useNow();
  const [kind, setKind] = useState<Kind>("creator");
  const invites = usePaginatedQuery(api.invites.list, { kind }, { initialNumItems: PAGE_SIZE });
  const revoke = useAction(api.invites.revoke);
  const [inviting, setInviting] = useState(false);
  const [target, setTarget] = useState<InviteDirectoryRow | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = KINDS.find((option) => option.id === kind)!;
  const loading = invites.status === "LoadingFirstPage";

  async function runRevoke() {
    if (target === null) return;
    setRevoking(true);
    setError(null);
    try {
      await revoke({ inviteId: target._id });
      toast.success(
        <>
          Invitation to <strong className="font-semibold">{target.email}</strong> revoked.
        </>,
      );
      setTarget(null);
    } catch (failure) {
      setError(revokeError(failure));
    } finally {
      setRevoking(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="w-full max-w-3xl space-y-6 rounded-lg bg-card p-5 shadow-card"
    >
      <h2 id={headingId} className="text-body font-medium">
        Invitations
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          aria-label="Invitation type"
          value={kind}
          onChange={(next: string) => setKind(next as Kind)}
        >
          {KINDS.map((option) => (
            <Segment key={option.id} value={option.id} label={option.label} />
          ))}
        </SegmentedControl>
        <Button type="button" size="sm" icon={RiMailAddLine} onClick={() => setInviting(true)}>
          {selected.invite}
        </Button>
      </div>
      {loading ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">Loading invitations…</span>
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} aria-hidden className="h-11 w-full rounded" />
          ))}
        </div>
      ) : invites.results.length === 0 ? (
        <p className="text-body-sm text-gray-500">{selected.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <Table bare className="min-w-[19rem]" aria-label="Pending invitations">
            <TableHeader>
              <TableHead>Email</TableHead>
              <TableHead className="w-28">Status</TableHead>
              <TableHead className="w-24">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableHeader>
            <TableBody>
              {invites.results.map((invite) => (
                <TableRow key={invite._id}>
                  {/* When it was sent and, for a company user, where it leads.
                      Both sit under the email so the row fits a phone. */}
                  <TableCell
                    secondary={
                      <>
                        Sent {formatRelativeTime(invite._creationTime, now)}
                        {invite.company ? (
                          <>
                            {" "}
                            · <span>{invite.company.name}</span>
                          </>
                        ) : null}
                      </>
                    }
                  >
                    {invite.email}
                  </TableCell>
                  <TableCell type="custom">
                    {invite.expiresAt < now ? (
                      <Tag tone="neutral">Expired</Tag>
                    ) : (
                      <Tag tone="primary">Pending</Tag>
                    )}
                  </TableCell>
                  <TableCell type="custom">
                    <Button
                      type="button"
                      variant="destructive-subtle"
                      size="sm"
                      onClick={() => {
                        setTarget(invite);
                        setError(null);
                      }}
                    >
                      Revoke
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {invites.status === "CanLoadMore" || invites.status === "LoadingMore" ? (
        <Button
          type="button"
          variant="secondary-subtle"
          size="sm"
          disabled={invites.status === "LoadingMore"}
          onClick={() => invites.loadMore(PAGE_SIZE)}
        >
          {invites.status === "LoadingMore" ? "Loading more…" : "Load more"}
        </Button>
      ) : null}
      <InviteModal
        key={kind}
        open={inviting}
        onOpenChange={setInviting}
        kinds={[kind, ...KINDS.map((option) => option.id).filter((id) => id !== kind)]}
      />
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !revoking) {
            setTarget(null);
            setError(null);
          }
        }}
        title="Revoke this invitation?"
        description={
          target ? `${target.email} will no longer be able to join with this invitation.` : ""
        }
        confirmLabel="Revoke invitation"
        confirmVariant="destructive"
        cancelVariant="secondary-subtle"
        pendingLabel="Revoking…"
        pending={revoking}
        error={error}
        onConfirm={() => void runRevoke()}
      />
    </section>
  );
}
