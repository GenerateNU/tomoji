"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiAuctionLine, RiFileList3Line, RiInformationLine, RiMoreFill } from "@remixicon/react";
import { usePaginatedQuery } from "convex-helpers/react/cache/hooks";
import { Tooltip } from "@base-ui/react/tooltip";
import { Fragment, useState } from "react";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CreatorCell } from "@/features/company-opportunities/modal/creator-cell";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import {
  formatCompensation,
  formatCurrency,
  paymentStatusLabel,
  type CompanyPayout,
} from "../lib/payout-format";
import { nextSort, sortPayouts, type PayoutSort, type PayoutSortKey } from "../lib/payout-sort";
import { DelayedLoading } from "./delayed-loading";

export const PAGE_SIZE = 25;
export type PayoutTab = "pending" | "approved";

/** One tab's payouts, loaded 25 at a time. Pay all reads the same pending pages. */
export function usePayoutRows(tab: PayoutTab) {
  return usePaginatedQuery(api.payouts.listForCompany, { tab }, { initialNumItems: PAGE_SIZE });
}

type Rows = ReturnType<typeof usePayoutRows>;
type MenuItem = {
  label: string;
  icon: IconComponent;
  onSelect: () => void;
  /** Red, placed after a divider. */
  destructive?: boolean;
};

const EMPTY = { pending: "Nothing owed right now", approved: "No past payments yet" };

/**
 * Held by an open dispute, so it's on the Held payments tab instead of Unpaid
 * or Past payments: earnings waiting for approval on a disputed assignment, or
 * approved ones whose charge the dispute stopped.
 */
export const isHeld = (payout: CompanyPayout) =>
  payout.approvalStatus === "pending"
    ? payout.review.hasOpenDispute
    : payout.paymentIssue === "payout_disputed";

/**
 * Unpaid lists payouts ready to pay with a Pay action; Past payments lists
 * approved ones with when the money reached the creator. Clicking a row opens
 * it (`onOpen`). `payBlocked` says why paying is off, such as no usable card
 * or a declined one; Pay is then shown but disabled, with the reason on hover.
 */
export function PayoutsTable({
  tab,
  rows: { results, status, loadMore },
  payBlocked = null,
  onOpen,
  onPay,
  onDispute,
}: {
  tab: PayoutTab;
  rows: Rows;
  payBlocked?: string | null;
  onOpen: (payout: CompanyPayout) => void;
  onPay?: (payout: CompanyPayout) => void;
  onDispute?: (payout: CompanyPayout) => void;
}) {
  const sorting = useSorting();
  if (status === "LoadingFirstPage") {
    return (
      <DelayedLoading>
        <div className="flex justify-center py-16">
          <Spinner size={32} label="Loading payouts" />
        </div>
      </DelayedLoading>
    );
  }
  const shown = sortPayouts(
    results.filter((payout) => !isHeld(payout)),
    sorting.sort,
  );
  const more = (status === "CanLoadMore" || status === "LoadingMore") && (
    <Button
      variant="secondary-subtle"
      className="self-center"
      disabled={status === "LoadingMore"}
      onClick={() => loadMore(PAGE_SIZE)}
    >
      {status === "LoadingMore" ? (
        <Spinner size={16} label="Loading more" className="text-current" />
      ) : (
        "Load more"
      )}
    </Button>
  );
  if (shown.length === 0) {
    // Everything loaded so far is held; it's on the Held payments tab.
    const message =
      tab === "pending" && results.length > 0 ? "Nothing ready to pay right now" : EMPTY[tab];
    return (
      <div className="flex flex-col gap-4 py-16">
        <p className="text-center text-body font-medium text-gray-950">{message}</p>
        {more}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Table
        bare
        aria-label={tab === "pending" ? "Earnings to pay" : "Past payments"}
        className="min-w-[44rem]"
      >
        <TableHeader>
          <TableHead className="w-[28%]" {...sorting.head("creator")}>
            Creator
          </TableHead>
          <TableHead {...sorting.head("compensation")}>Compensation</TableHead>
          <TableHead {...sorting.head("campaign")}>Campaign</TableHead>
          {tab === "approved" && <TableHead {...sorting.head("paid")}>Date paid</TableHead>}
          <TableHead {...sorting.head("amount")}>Amount</TableHead>
          <TableHead className="w-44">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableHeader>
        <TableBody>
          {shown.map((payout) => (
            <PayoutRow key={payout._id} payout={payout} tab={tab}>
              {tab === "pending" && onPay && payout.review.canApprove && (
                <Button
                  variant="primary-subtle"
                  size="sm"
                  disabled={payBlocked !== null}
                  title={payBlocked ?? undefined}
                  onClick={() => onPay(payout)}
                >
                  Pay
                </Button>
              )}
              <RowMenu
                items={[
                  tab === "pending"
                    ? {
                        label: "View earnings",
                        icon: RiFileList3Line,
                        onSelect: () => onOpen(payout),
                      }
                    : {
                        label: "View receipt",
                        icon: RiFileList3Line,
                        onSelect: () => onOpen(payout),
                      },
                  // Destructive, so last and after a divider, as the design system's Menu asks.
                  ...(tab === "pending" && onDispute && payout.review.canApprove
                    ? [
                        {
                          label: "Open dispute",
                          icon: RiAuctionLine,
                          destructive: true,
                          onSelect: () => onDispute(payout),
                        },
                      ]
                    : []),
                ]}
              />
            </PayoutRow>
          ))}
        </TableBody>
      </Table>
      {more}
    </div>
  );
}

/**
 * The Held payments tab: unpaid earnings on an assignment with an open
 * dispute, such as one the company opened by rejecting them. They can't be
 * paid until the dispute closes, then they move back to Unpaid. Reads the same
 * pages as Unpaid, so loading more here loads more there too.
 */
export function HeldPayouts({
  pending,
  approved,
  onReview,
  onReceipt,
  onViewDispute,
}: {
  pending: Rows;
  approved: Rows;
  onReview: (payout: CompanyPayout) => void;
  onReceipt: (payout: CompanyPayout) => void;
  onViewDispute: (disputeId: Id<"disputes">) => void;
}) {
  const sorting = useSorting();
  if (pending.status === "LoadingFirstPage" || approved.status === "LoadingFirstPage") {
    return (
      <DelayedLoading>
        <div className="flex justify-center py-16">
          <Spinner size={32} label="Loading payouts" />
        </div>
      </DelayedLoading>
    );
  }
  const held = sortPayouts(
    [...pending.results.filter(isHeld), ...approved.results.filter(isHeld)],
    sorting.sort,
  );
  const canLoadMore = [pending, approved].some(
    (rows) => rows.status === "CanLoadMore" || rows.status === "LoadingMore",
  );
  const loadingMore = [pending, approved].some((rows) => rows.status === "LoadingMore");
  const more = canLoadMore && (
    <Button
      variant="secondary-subtle"
      className="self-center"
      disabled={loadingMore}
      onClick={() => {
        if (pending.status === "CanLoadMore") pending.loadMore(PAGE_SIZE);
        if (approved.status === "CanLoadMore") approved.loadMore(PAGE_SIZE);
      }}
    >
      {loadingMore ? (
        <Spinner size={16} label="Loading more" className="text-current" />
      ) : (
        "Load more"
      )}
    </Button>
  );
  if (held.length === 0) {
    return (
      <div className="flex flex-col gap-4 py-16">
        <p className="text-center text-body font-medium text-gray-950">Nothing on hold</p>
        {more}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Table bare aria-label="Held payments" className="min-w-[44rem]">
        <TableHeader>
          <TableHead className="w-[28%]" {...sorting.head("creator")}>
            Creator
          </TableHead>
          <TableHead {...sorting.head("compensation")}>Compensation</TableHead>
          <TableHead {...sorting.head("campaign")}>Campaign</TableHead>
          <TableHead {...sorting.head("amount")}>Amount</TableHead>
          <TableHead className="w-44">
            <span className="sr-only">Status</span>
          </TableHead>
        </TableHeader>
        <TableBody>
          {held.map((payout) => {
            const wasApproved = payout.approvalStatus === "approved";
            return (
              <PayoutRow key={payout._id} payout={payout} tab="pending">
                {/* A status chip sized like Unpaid's Pay; its icon explains the hold.
                    The dispute itself is reached from the row menu. */}
                <span className="inline-flex h-8.25 items-center gap-1 rounded-sm bg-red-100 pr-3 pl-1.5 text-body font-medium whitespace-nowrap text-red-700">
                  <HoldInfo />
                  Dispute open
                </span>
                <RowMenu
                  items={[
                    wasApproved
                      ? {
                          label: "View receipt",
                          icon: RiFileList3Line,
                          onSelect: () => onReceipt(payout),
                        }
                      : {
                          label: "View earnings",
                          icon: RiFileList3Line,
                          onSelect: () => onReview(payout),
                        },
                    ...(payout.openDisputeId !== null
                      ? [
                          {
                            label: "View dispute",
                            icon: RiAuctionLine,
                            onSelect: () => onViewDispute(payout.openDisputeId!),
                          },
                        ]
                      : []),
                  ]}
                />
              </PayoutRow>
            );
          })}
        </TableBody>
      </Table>
      {more}
    </div>
  );
}

/**
 * Why a held payout is held, as a tooltip on an info icon. Hover only (and
 * keyboard focus, so it can still be read); clicking does nothing. Styled as
 * the design system's overlay surface: white, rounded, `shadow-overlay`.
 */
function HoldInfo() {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={100}
        aria-label="Why this payment is on hold"
        className={cn(
          "flex size-6 cursor-default items-center justify-center rounded-full text-red-700",
          focusRing,
        )}
      >
        <RiInformationLine size={16} aria-hidden />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner side="top" align="end" sideOffset={8} collisionPadding={16}>
          <Tooltip.Popup className="w-max max-w-80 rounded-md bg-gray-0 px-3 py-2 text-left text-body-sm font-medium text-gray-950 shadow-overlay outline-none">
            Payment is withheld while a dispute is open
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * Column sorting over the loaded rows. Every sortable header shows the arrows;
 * the one driving the order shows its direction.
 */
function useSorting() {
  const [sort, setSort] = useState<PayoutSort>(null);
  return {
    sort,
    head: (key: PayoutSortKey) => ({
      sort: sort?.key === key ? sort.direction : ("unsorted" as const),
      onSort: () => setSort((current) => nextSort(current, key)),
    }),
  };
}

/** One payout's cells; `children` are its actions. Rows don't open anything themselves. */
function PayoutRow({
  payout,
  tab,
  children,
}: {
  payout: CompanyPayout;
  tab: PayoutTab;
  children: React.ReactNode;
}) {
  return (
    <TableRow>
      <TableCell type="custom">
        <CreatorCell creatorId={payout.creatorId} />
      </TableCell>
      <TableCell>{formatCompensation(payout)}</TableCell>
      <TableCell>{payout.campaignTitle ?? "Deleted campaign"}</TableCell>
      {tab === "approved" && (
        <TableCell
          className={payout.paymentStatus === "needsAttention" ? "text-red-700" : undefined}
        >
          {paymentStatusLabel(payout)}
        </TableCell>
      )}
      <TableCell>{formatCurrency(payout.amount, payout.currency)}</TableCell>
      <TableCell type="custom">
        <div className="flex w-full items-center justify-end gap-4">{children}</div>
      </TableCell>
    </TableRow>
  );
}

function RowMenu({ items }: { items: MenuItem[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Payout actions"
        className={cn("cursor-pointer rounded-xs text-gray-500 hover:text-gray-950", focusRing)}
      >
        <RiMoreFill {...iconProps} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item, index) => (
          <Fragment key={item.label}>
            {item.destructive && index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              icon={item.icon}
              variant={item.destructive ? "destructive" : "default"}
              onClick={item.onSelect}
            >
              {item.label}
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
