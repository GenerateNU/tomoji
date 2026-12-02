"use client";

import type { Doc } from "@convex/_generated/dataModel";
import type { CompanyMember } from "@convex/models/companyUsers";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTime } from "@/lib/relative-time";
import { TeamRowMenu, type RowAction } from "./team-row-menu";

export type TeamRow =
  | { kind: "member"; key: string; name: string; member: CompanyMember }
  | { kind: "invite"; key: string; name: string; invite: Doc<"invites"> };

const roleLabel = (role: "admin" | "member") => (role === "admin" ? "Admin" : "Member");

/** Members and pending invitations in one table, sorted by name. */
export function TeamTable({
  rows,
  currentUserId,
  canManage,
  direction,
  onToggleSort,
  actionsFor,
}: {
  rows: TeamRow[];
  currentUserId: string;
  canManage: boolean;
  direction: "ascending" | "descending";
  onToggleSort: () => void;
  actionsFor: (row: TeamRow) => RowAction[];
}) {
  const now = useNow();
  return (
    <Table bare className="min-w-[32rem]" aria-label="Workspace members">
      <TableHeader divider>
        <TableHead sort={direction} onSort={onToggleSort} className="w-2/5">
          Name
        </TableHead>
        <TableHead className="w-1/5">Role</TableHead>
        <TableHead className="w-1/4">Status</TableHead>
        {canManage ? (
          <TableHead className="w-12">
            <span className="sr-only">Actions</span>
          </TableHead>
        ) : null}
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const isMember = row.kind === "member";
          const email = isMember ? row.member.email : row.invite.email;
          const role = isMember ? row.member.role : (row.invite.role ?? "member");
          const isYou = isMember && row.member.userId === currentUserId;
          const expired = !isMember && row.invite.expiresAt < now;
          const actions = canManage && !isYou ? actionsFor(row) : [];
          return (
            <TableRow key={row.key} divider>
              <TableCell
                type="avatar"
                avatar={<Avatar size={32} initials={getInitials(row.name)} />}
                secondary={row.name !== email ? email : undefined}
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span className="truncate">{row.name}</span>
                  {isYou ? <Badge>You</Badge> : null}
                </span>
              </TableCell>
              <TableCell>{roleLabel(role)}</TableCell>
              <TableCell>
                {isMember ? (
                  "Active"
                ) : expired ? (
                  <Badge tone="destructive">Invite expired</Badge>
                ) : (
                  `Invited ${formatRelativeTime(row.invite._creationTime, now)}`
                )}
              </TableCell>
              {canManage ? (
                <TableCell>
                  {actions.length > 0 ? <TeamRowMenu name={row.name} actions={actions} /> : null}
                </TableCell>
              ) : null}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
