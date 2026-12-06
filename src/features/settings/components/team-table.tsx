"use client";

import type { Doc } from "@convex/_generated/dataModel";
import type { CompanyMember } from "@convex/models/companyUsers";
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
    <Table bare className="min-w-[28rem]" aria-label="Team">
      <TableHeader>
        {/* The sort icon shows the direction; the label stays muted like the design. */}
        <TableHead
          sort={direction}
          onSort={onToggleSort}
          className="text-gray-500 [&_button[data-sorted]]:text-gray-500"
        >
          Name
        </TableHead>
        <TableHead className="w-44">Role</TableHead>
        {canManage ? (
          <TableHead className="w-10">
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
            <TableRow key={row.key}>
              <TableCell
                type="avatar"
                secondary={
                  isMember
                    ? row.name !== email
                      ? email
                      : undefined
                    : `Invited ${formatRelativeTime(row.invite._creationTime, now)}`
                }
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  <span className="truncate">{row.name}</span>
                  {isYou ? <Badge className="shrink-0">You</Badge> : null}
                </span>
              </TableCell>
              <TableCell type="custom">
                <Badge
                  tone={
                    expired ? "destructive" : role === "admin" && isMember ? "primary" : "neutral"
                  }
                  className="shrink-0"
                >
                  {role === "admin" ? "Admin" : "Member"}
                  {isMember ? null : expired ? " · Expired" : " · Pending"}
                </Badge>
              </TableCell>
              {canManage ? (
                <TableCell type="custom" className="[&>div]:justify-end">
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
