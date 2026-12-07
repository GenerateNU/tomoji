"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { Spinner } from "@/components/spinner";
import { Avatar, getInitials } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DelayedLoading } from "@/features/payouts/components/delayed-loading";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import {
  disputeStatus,
  disputeTitle,
  formatShortDisputeDate,
  type DisputeView,
} from "../lib/dispute-labels";
import { DisputeStatusTag } from "./dispute-status-tag";
import { NoDisputes } from "./no-disputes";

const PAGE_SIZE = 25;

type SortKey = "creator" | "title" | "created" | "status";
type Sort = { key: SortKey; direction: "ascending" | "descending" } | null;

const compare: Record<SortKey, (a: DisputeView, b: DisputeView) => number> = {
  creator: (a, b) => creatorOf(a).localeCompare(creatorOf(b)),
  title: (a, b) => disputeTitle(a).localeCompare(disputeTitle(b)),
  created: (a, b) => a._creationTime - b._creationTime,
  status: (a, b) =>
    disputeStatus(a, "company").label.localeCompare(disputeStatus(b, "company").label),
};

function creatorOf(dispute: DisputeView): string {
  return dispute.creatorName ?? "";
}

/**
 * One tab of the company's disputes. Every column sorts the rows loaded so
 * far, as Pay out does; with nothing chosen they keep the server's order
 * (open newest first, past most recently closed first). Clicking a row opens
 * the dispute.
 */
export function CompanyDisputesTable({
  status,
  onOpen,
}: {
  status: "open" | "resolved";
  onOpen: (disputeId: Id<"disputes">) => void;
}) {
  const {
    results,
    status: loadStatus,
    loadMore,
  } = usePaginatedQuery(api.disputes.list, { status }, { initialNumItems: PAGE_SIZE });
  const [sort, setSort] = useState<Sort>(null);

  if (loadStatus === "LoadingFirstPage") {
    return (
      <DelayedLoading>
        <div className="flex justify-center py-16">
          <Spinner size={32} label="Loading disputes" />
        </div>
      </DelayedLoading>
    );
  }
  if (results.length === 0) return <NoDisputes status={status} viewer="company" />;

  const rows =
    sort === null
      ? results
      : [...results].sort((a, b) =>
          sort.direction === "ascending" ? compare[sort.key](a, b) : compare[sort.key](b, a),
        );
  const head = (key: SortKey) => ({
    sort: sort?.key === key ? sort.direction : ("unsorted" as const),
    onSort: () =>
      setSort((current) =>
        current?.key !== key
          ? { key, direction: "ascending" }
          : {
              key,
              direction: current.direction === "ascending" ? "descending" : "ascending",
            },
      ),
  });

  return (
    <div className="flex flex-col gap-4">
      {/* Rows hover past the text, so the table reaches 12px into the page margin
          and the outer cells pad it back in line with the heading and tabs. */}
      <div className="-mx-3">
        <Table
          bare
          aria-label={status === "open" ? "Active disputes" : "Past disputes"}
          className="min-w-[44rem]"
        >
          <TableHeader>
            <TableHead className="w-[26%] pl-3" {...head("creator")}>
              Creator
            </TableHead>
            <TableHead className="w-[38%]" {...head("title")}>
              Title
            </TableHead>
            <TableHead {...head("created")}>Date created</TableHead>
            <TableHead className="last:pr-3" {...head("status")}>
              Status
            </TableHead>
          </TableHeader>
          <TableBody>
            {rows.map((dispute) => {
              const name = dispute.creatorName ?? "Unavailable creator";
              return (
                <TableRow
                  key={dispute._id}
                  onClick={() => onOpen(dispute._id)}
                  className="cursor-pointer hover:[&>td]:bg-gray-25 [&>td]:text-body [&>td:first-child]:rounded-l-lg [&>td:first-child]:pl-3 [&>td:last-child]:rounded-r-lg [&>td:last-child]:pr-3"
                >
                  <TableCell avatar={<Avatar size={32} initials={getInitials(name)} />}>
                    <span className="font-medium">{name}</span>
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(dispute._id);
                      }}
                      className={cn(
                        "w-full cursor-pointer truncate rounded-xs text-left",
                        focusRing,
                      )}
                    >
                      {disputeTitle(dispute)}
                    </button>
                  </TableCell>
                  <TableCell>{formatShortDisputeDate(dispute._creationTime)}</TableCell>
                  <TableCell type="custom">
                    <DisputeStatusTag dispute={dispute} viewer="company" />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {(loadStatus === "CanLoadMore" || loadStatus === "LoadingMore") && (
        <Button
          variant="secondary-subtle"
          className="self-center"
          disabled={loadStatus === "LoadingMore"}
          onClick={() => loadMore(PAGE_SIZE)}
        >
          {loadStatus === "LoadingMore" ? (
            <Spinner size={16} label="Loading more" className="text-current" />
          ) : (
            "Load more"
          )}
        </Button>
      )}
    </div>
  );
}
