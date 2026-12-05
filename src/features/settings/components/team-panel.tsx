"use client";

import {
  RiDeleteBin6Line,
  RiMailSendLine,
  RiUserSettingsLine,
  RiUserUnfollowLine,
} from "@remixicon/react";

import { useState } from "react";
import { useAction } from "convex/react";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import type { CompanyMember } from "@convex/models/companyUsers";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import { memberName } from "@/features/team/lib/member-name";
import type { Me } from "@/features/users/hooks/use-me";
import { useNow } from "@/hooks/use-now";
import { settingsError, revokeError } from "../lib/settings-errors";
import { ChangeRoleDialog } from "./change-role-dialog";
import { InvitationsSentDialog } from "./invitations-sent-dialog";
import { InviteBar, type InviteResults } from "./invite-bar";
import { SettingsPanelFrame } from "./settings-panel-frame";
import { SettingsSkeleton } from "./settings-skeleton";
import type { RowAction } from "./team-row-menu";
import { TeamTable, type TeamRow } from "./team-table";

const PAGE_SIZE = 100;

type Confirm =
  | { kind: "remove"; member: CompanyMember }
  | { kind: "revoke"; invite: Doc<"invites"> };

/** Members and pending invitations. Admins can invite and manage; members only look. */
export function TeamPanel({
  me,
  companyName,
}: {
  me: Extract<Me, { synced: true; role: "company" }>;
  companyName: string;
}) {
  const isAdmin = me.companyRole === "admin";
  const now = useNow();
  const members = usePaginatedQuery(api.companyUsers.list, {}, { initialNumItems: PAGE_SIZE });
  const invites = usePaginatedQuery(api.invites.listMine, isAdmin ? {} : "skip", {
    initialNumItems: PAGE_SIZE,
  });
  const removeMember = useAction(api.companyUsers.remove);
  const revoke = useAction(api.invites.revokeMine);
  const resend = useAction(api.invites.resendMine);
  const [direction, setDirection] = useState<"ascending" | "descending">("ascending");
  const [sent, setSent] = useState<InviteResults | null>(null);
  const [roleTarget, setRoleTarget] = useState<CompanyMember | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [resending, setResending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loading =
    members.status === "LoadingFirstPage" || (isAdmin && invites.status === "LoadingFirstPage");
  const rows: TeamRow[] = [
    ...members.results.map((member): TeamRow => ({
      kind: "member",
      key: member.membershipId,
      name: memberName(member),
      member,
    })),
    ...invites.results.map((invite): TeamRow => ({
      kind: "invite",
      key: invite._id,
      name: invite.email,
      invite,
    })),
  ].sort((a, b) => a.name.localeCompare(b.name) * (direction === "ascending" ? 1 : -1));

  function actionsFor(row: TeamRow): RowAction[] {
    if (row.kind === "member") {
      return [
        {
          id: "role",
          label: "Change role",
          icon: RiUserSettingsLine,
          onSelect: () => setRoleTarget(row.member),
        },
        {
          id: "remove",
          label: "Remove from team",
          icon: RiUserUnfollowLine,
          destructive: true,
          onSelect: () => setConfirm({ kind: "remove", member: row.member }),
        },
      ];
    }
    return [
      {
        id: "resend",
        label: row.invite.expiresAt < now ? "Send new invitation" : "Resend invitation",
        icon: RiMailSendLine,
        onSelect: () => void resendInvite(row.invite),
      },
      {
        id: "revoke",
        label: "Revoke invitation",
        icon: RiDeleteBin6Line,
        destructive: true,
        onSelect: () => setConfirm({ kind: "revoke", invite: row.invite }),
      },
    ];
  }

  async function resendInvite(invite: Doc<"invites">) {
    if (resending !== null) return;
    setResending(invite._id);
    setError(null);
    try {
      const outcome = await resend({ inviteId: invite._id });
      toast.success(
        outcome === "reissued"
          ? `New invitation sent to ${invite.email}.`
          : `Invitation resent to ${invite.email}.`,
      );
    } catch (failure) {
      setError(settingsError(failure, "We couldn't resend that invitation. Try again."));
    } finally {
      setResending(null);
    }
  }

  async function runConfirmed() {
    if (confirm === null) return;
    setConfirming(true);
    setConfirmError(null);
    try {
      if (confirm.kind === "remove") {
        await removeMember({ membershipId: confirm.member.membershipId });
        toast.success(`${memberName(confirm.member)} was removed.`);
      } else {
        await revoke({ inviteId: confirm.invite._id });
        toast.success("Invitation revoked.");
      }
      setConfirm(null);
    } catch (failure) {
      setConfirmError(
        confirm.kind === "remove"
          ? settingsError(failure, "We couldn't remove them. Try again.")
          : revokeError(failure),
      );
    } finally {
      setConfirming(false);
    }
  }

  const canLoadMore = members.status === "CanLoadMore" || invites.status === "CanLoadMore";
  const loadingMore = members.status === "LoadingMore" || invites.status === "LoadingMore";

  return (
    <SettingsPanelFrame tab="team" title="Team" error={error}>
      {isAdmin ? <InviteBar onSent={setSent} /> : null}
      {loading ? (
        <SettingsSkeleton label="Loading team…" />
      ) : rows.length === 0 ? (
        <p className="text-body text-gray-500">No one to show yet.</p>
      ) : (
        <TeamTable
          rows={rows}
          currentUserId={me.userId}
          canManage={isAdmin}
          direction={direction}
          onToggleSort={() => setDirection((d) => (d === "ascending" ? "descending" : "ascending"))}
          actionsFor={actionsFor}
        />
      )}
      {canLoadMore || loadingMore ? (
        <Button
          type="button"
          variant="secondary-subtle"
          size="sm"
          className="self-start"
          disabled={loadingMore}
          onClick={() => {
            if (members.status === "CanLoadMore") members.loadMore(PAGE_SIZE);
            if (invites.status === "CanLoadMore") invites.loadMore(PAGE_SIZE);
          }}
        >
          {loadingMore ? "Loading more…" : "Load more"}
        </Button>
      ) : null}
      <InvitationsSentDialog
        results={sent}
        companyName={companyName}
        onClose={() => setSent(null)}
      />
      <ChangeRoleDialog
        key={roleTarget?.membershipId ?? "none"}
        member={roleTarget}
        onClose={() => setRoleTarget(null)}
      />
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            setConfirmError(null);
          }
        }}
        title={confirm?.kind === "remove" ? "Remove this member?" : "Revoke this invitation?"}
        description={
          confirm?.kind === "remove"
            ? `${memberName(confirm.member)} loses access to ${companyName}. Their past work stays with the company.`
            : confirm
              ? `${confirm.invite.email} will no longer be able to join with this invitation.`
              : ""
        }
        confirmLabel={confirm?.kind === "remove" ? "Remove" : "Revoke"}
        confirmVariant="destructive"
        cancelVariant="secondary-subtle"
        pending={confirming}
        error={confirmError}
        onConfirm={() => void runConfirmed()}
      />
    </SettingsPanelFrame>
  );
}
