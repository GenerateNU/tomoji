"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { Spinner } from "@/components/spinner";
import { CreatorAvatar } from "@/components/creator-avatar";
import { CompanyAvatar, getInitials } from "@/components/ui/avatar";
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
import { useCompanyLogo } from "@/hooks/use-company-logo";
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

type Viewer = "creator" | "company";
type SortKey = "party" | "title" | "created" | "status";
type Sort = { key: SortKey; direction: "ascending" | "descending" } | null;

/** The other side of the dispute: companies see the creator, creators the company. */
function partyOf(dispute: DisputeView, viewer: Viewer): string {
  return viewer === "company" ? (dispute.creatorName ?? "") : dispute.companyName;
}

function comparer(viewer: Viewer): Record<SortKey, (a: DisputeView, b: DisputeView) => number> {
  return {
    party: (a, b) => partyOf(a, viewer).localeCompare(partyOf(b, viewer)),
    title: (a, b) => disputeTitle(a).localeCompare(disputeTitle(b)),
    created: (a, b) => a._creationTime - b._creationTime,
    status: (a, b) => disputeStatus(a).label.localeCompare(disputeStatus(b).label),
  };
}

/**
 * One tab of disputes, for either side. Every column sorts the rows loaded so
 * far, as Pay out does; with nothing chosen they keep the server's order
 * (open newest first, past most recently closed first). Clicking a row opens
 * the dispute.
 */
export function DisputesTable({
  status,
  viewer,
  onOpen,
}: {
  status: "open" | "resolved";
  viewer: Viewer;
  onOpen: (dispute: DisputeView) => void;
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
  if (results.length === 0) return <NoDisputes status={status} viewer={viewer} />;

  const compare = comparer(viewer);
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
            <TableHead className="w-[26%] pl-3" {...head("party")}>
              {viewer === "company" ? "Creator" : "Company"}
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
              const name =
                viewer === "company"
                  ? (dispute.creatorName ?? "Unavailable creator")
                  : dispute.companyName;
              const avatar =
                viewer === "company" ? (
                  <CreatorAvatar name={name} mediaId={dispute.creatorPictureId} />
                ) : (
                  <DisputeCompanyLogo name={name} mediaId={dispute.companyLogoMediaId} />
                );
              return (
                <TableRow
                  key={dispute._id}
                  onClick={() => onOpen(dispute)}
                  className="cursor-pointer hover:[&>td]:bg-gray-25 [&>td]:text-body [&>td:first-child]:rounded-l-lg [&>td:first-child]:pl-3 [&>td:last-child]:rounded-r-lg [&>td:last-child]:pr-3"
                >
                  <TableCell avatar={avatar}>
                    <span className="font-medium">{name}</span>
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(dispute);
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
                    <DisputeStatusTag dispute={dispute} />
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

/**
 * The company's mark on a creator's dispute row. Its own component because the
 * logo is a hook and the rows are a map; it falls back to the company's
 * initials while the image loads or when there is none.
 */
function DisputeCompanyLogo({ name, mediaId }: { name: string; mediaId?: Id<"mediaUploads"> }) {
  const logo = useCompanyLogo(mediaId);
  return <CompanyAvatar size={32} src={logo.url} initials={getInitials(name)} />;
}
