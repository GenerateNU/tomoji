"use client";

import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { TableBody, TableCard, TableHead, TableHeader } from "@/components/ui/table";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { dropQueryParam, useLinkedItem } from "@/hooks/use-linked-item";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useNow } from "@/hooks/use-now";
import { useStableQuery } from "@/hooks/use-stable-query";
import { cn } from "@/lib/utils";
import { OpportunityModal } from "@/features/opportunities/components/opportunity-modal";
import { applicationTab, type ApplicationStatus } from "../lib/application-status";
import {
  useApplicationsTable,
  type ApplicationSortKey,
  type ApplicationTab,
  type ApplicationsTable,
} from "../hooks/use-applications-table";
import { ApplicationCardList, ApplicationSortSelect } from "./application-card-list";
import { usePrefetchedTabs } from "../hooks/use-prefetched-tabs";
import { ApplicationFilters } from "./application-filters";
import { ApplicationsEmptyState } from "./applications-empty-state";
import { OfferAcceptedModal } from "./offer-accepted-modal";
import { OfferModal } from "./offer-modal";
import { ApplicationRow } from "./application-row";
import { ApplicationsPagination } from "./applications-pagination";
import { ApplicationsResultsSkeleton } from "./applications-page-skeleton";
import { TAB_CONFIG } from "./tab-config";

type TabCount = { count: number; isCapped: boolean };

/** "31", or "300+" when the count stopped at the read limit. */
function formatTabCount({ count, isCapped }: TabCount): string {
  return isCapped ? `${count}+` : String(count);
}

function ApplicationTabs({
  tab,
  onTabChange,
  counts,
  children,
}: {
  tab: ApplicationTab;
  onTabChange: (tab: ApplicationTab) => void;
  counts: FunctionReturnType<typeof api.applications.searchMine>["counts"] | undefined;
  children: ReactNode;
}) {
  return (
    <Tabs
      value={tab}
      onValueChange={(next) => {
        if (next === "applications" || next === "offers" || next === "accepted") onTabChange(next);
      }}
      className="gap-6 md:gap-8"
    >
      {/* Scrolls sideways on narrow screens instead of wrapping the tabs. */}
      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
        <TabsList className="w-max min-w-full">
          <TabsTrigger value="applications">
            Applications
            {counts && <TabsCount>{formatTabCount(counts.applications)}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="offers">
            Offers
            {counts && <TabsCount>{formatTabCount(counts.offers)}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="accepted">
            Accepted
            {counts && <TabsCount>{formatTabCount(counts.accepted)}</TabsCount>}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value={tab} className="flex flex-col gap-6 md:gap-8">
        {children}
      </TabsContent>
    </Tabs>
  );
}

function ApplicationsError({ onRetry, onClear }: { onRetry: () => void; onClear: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3">
      <p className="text-body text-gray-700">We couldn&apos;t load your applications.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onRetry}>Try again</Button>
        <Button variant="secondary-subtle" onClick={onClear}>
          Clear filters
        </Button>
      </div>
    </div>
  );
}

function NeverHadState({ tab }: { tab: ApplicationTab }) {
  if (tab === "offers") {
    return (
      <ApplicationsEmptyState
        title="No offers yet."
        description="When a company sends you an offer, it appears here. Offers usually last 48 hours."
      />
    );
  }
  if (tab === "accepted") {
    return (
      <ApplicationsEmptyState
        title="No accepted offers yet."
        description="Offers you accept appear here."
      />
    );
  }
  return (
    <ApplicationsEmptyState
      title="You haven't applied to anything yet."
      description="When you apply to an opportunity, you can follow its status here."
    />
  );
}

function ApplicationsContent({
  table,
  linkedApplicationId,
}: {
  table: ApplicationsTable;
  linkedApplicationId?: string;
}) {
  const isWide = useMediaQuery("(min-width: 768px)");
  const now = useNow();
  const resultsRef = useRef<HTMLElement>(null);
  const [openApplicationId, setOpenApplicationId] = useState<string | null>(null);
  // Kept apart from the id so the modal's content doesn't change as it closes.
  const [modalOpen, setModalOpen] = useState(false);
  // The success dialog's count is kept apart from `acceptedOpen` for the same reason.
  const [accepted, setAccepted] = useState<{ deliverableCount: number } | null>(null);
  const [acceptedOpen, setAcceptedOpen] = useState(false);
  const router = useRouter();
  usePrefetchedTabs();
  // Keeps the current rows on screen while a new filter or page loads.
  const { data: latest, isStale } = useStableQuery(api.applications.searchMine, table.args);
  // Rows of the other tab have different columns, so they are never shown under this tab's headers.
  const data = latest?.tab === table.tab ? latest : undefined;
  const { noun, tableTitle, hideTitle, opensModal, columns } = TAB_CONFIG[table.tab];

  // The server clamps a page past the end, e.g. after rows were removed.
  const { page, setPage } = table;
  useEffect(() => {
    if (data !== undefined && !isStale && data.page !== page) setPage(data.page);
  }, [data, isStale, page, setPage]);

  function goToPage(next: number) {
    table.setPage(next);
    // Moves keyboard and screen-reader users to the new rows instead of the pager.
    resultsRef.current?.focus();
  }

  const openOffer = opensModal
    ? (applicationId: Id<"applications">) => {
        setOpenApplicationId(applicationId);
        setModalOpen(true);
      }
    : undefined;

  // A linked offer opens whichever tab is showing, then moves to the tab that
  // lists it once its status loads. A bad or someone else's ID shows the
  // modal's unavailable state.
  const [syncTabFor, setSyncTabFor] = useState<string | null>(null);
  const changeModalOpen = useLinkedItem("application", linkedApplicationId, {
    onOpen: (id) => {
      setOpenApplicationId(id);
      setModalOpen(true);
      setSyncTabFor(id);
    },
    onOpenChange: (open) => {
      setModalOpen(open);
      // Closed before its status loaded: don't move the tab later for this ID.
      if (!open) setSyncTabFor(null);
    },
  });

  // Only the linked offer moves the tab, and only once; a row opened from the
  // table is already on its tab.
  function onOfferStatus(status: ApplicationStatus) {
    if (syncTabFor === null || syncTabFor !== openApplicationId) return;
    setSyncTabFor(null);
    table.setTab(applicationTab(status));
  }

  // Back to the title that opened the offer, or to the results when the row has
  // left the tab, e.g. after the offer was accepted.
  const returnFocus = useCallback(() => {
    const title =
      openApplicationId === null
        ? null
        : // Escaped: the ID can come from a link, and a quote in it would make the selector throw.
          document.querySelector<HTMLElement>(
            `[data-offer-title="${CSS.escape(openApplicationId)}"]`,
          );
    return title ?? resultsRef.current;
  }, [openApplicationId]);

  const headProps = (key: ApplicationSortKey) => ({
    sort: table.sort.key === key ? table.sort.direction : ("unsorted" as const),
    onSort: () => table.toggleSort(key),
  });

  const neverHad = data !== undefined && data.counts[table.tab].count === 0 && !table.hasFilters;

  let results;
  if (data === undefined) {
    results = (
      <>
        <span className="sr-only" role="status">
          Loading {noun}…
        </span>
        <ApplicationsResultsSkeleton tab={table.tab} />
      </>
    );
  } else if (neverHad) {
    results = <NeverHadState tab={table.tab} />;
  } else if (data.totalCount === 0) {
    results = <ApplicationsEmptyState title={`No ${noun} match your filters.`} />;
  } else if (isWide) {
    results = (
      <TableCard
        title={tableTitle}
        hideTitle={hideTitle}
        count={data.totalCount}
        bare
        className="[&_table]:min-w-176"
      >
        <TableHeader>
          {columns.map((column) => (
            <TableHead
              key={column.sortKey}
              className={column.className}
              {...headProps(column.sortKey)}
            >
              {column.label}
            </TableHead>
          ))}
        </TableHeader>
        <TableBody>
          {data.rows.map((row) => (
            <ApplicationRow
              key={row.applicationId}
              row={row}
              now={now}
              tab={table.tab}
              onOpen={openOffer}
            />
          ))}
        </TableBody>
      </TableCard>
    );
  } else {
    results = (
      <div className="flex flex-col gap-4">
        <ApplicationSortSelect tab={table.tab} sort={table.sort} onSortChange={table.setSort} />
        <ApplicationCardList rows={data.rows} now={now} tab={table.tab} onOpen={openOffer} />
      </div>
    );
  }

  const tabCount = data?.counts[table.tab];
  // Only dims rows that are the same tab's; the other tab's are replaced by a skeleton.
  const isDimmed = isStale && data !== undefined;

  return (
    <>
      <ApplicationTabs tab={table.tab} onTabChange={table.setTab} counts={data?.counts}>
        <ApplicationFilters table={table} />
        <section
          ref={resultsRef}
          aria-label={tableTitle}
          aria-busy={data === undefined || isStale}
          tabIndex={-1}
          className={cn(
            "flex flex-col gap-3 outline-none transition-opacity",
            isDimmed && "opacity-60",
          )}
        >
          {results}
          {tabCount?.isCapped && (
            <p className="text-body-sm text-gray-500">
              Showing your {tabCount.count} most recent {noun}.
            </p>
          )}
        </section>
        {data !== undefined && data.pageCount > 1 && (
          <ApplicationsPagination
            page={data.page}
            pageCount={data.pageCount}
            onPageChange={goToPage}
          />
        )}
      </ApplicationTabs>
      <OfferModal
        applicationId={openApplicationId}
        open={modalOpen}
        onOpenChange={changeModalOpen}
        finalFocus={returnFocus}
        onStatus={onOfferStatus}
        onAccepted={({ deliverableCount }) => {
          changeModalOpen(false);
          setAccepted({ deliverableCount });
          setAcceptedOpen(true);
        }}
      />
      <OfferAcceptedModal
        open={acceptedOpen}
        deliverableCount={accepted?.deliverableCount ?? 1}
        onDismiss={() => setAcceptedOpen(false)}
        onGoToAssignments={() => {
          setAcceptedOpen(false);
          router.push("/assignments");
        }}
        finalFocus={returnFocus}
      />
    </>
  );
}

/**
 * The calling creator's applications: tabs with counts, search, filters, sortable rows, and pages.
 * `linkedApplicationId` comes from `?application=<id>` and opens that offer;
 * `linkedOpportunityId` comes from `?opportunity=<id>` and opens the opportunity
 * the creator applied to, for application notifications that aren't offers.
 */
export function CreatorApplications({
  linkedApplicationId,
  linkedOpportunityId,
}: {
  linkedApplicationId?: string;
  linkedOpportunityId?: string;
}) {
  const table = useApplicationsTable();
  // Remounting the boundary is what clears a failed read.
  const [attempt, setAttempt] = useState(0);

  // Kept after closing so the dialog keeps its content while it animates out.
  const [opportunityId, setOpportunityId] = useState<string | null>(null);
  const [opportunityOpen, setOpportunityOpen] = useState(false);
  // Here rather than in ApplicationsContent because the tab state lives in this
  // component, and onOpen runs during render: only a component's own state may
  // be set then. The Applications tab lists every application that isn't an offer.
  // A link names one item. If it names both, the offer wins: two stacked
  // modals would each try to move the tab. The ignored parameter is dropped
  // too, or closing the offer would make it look like a new link.
  const linkedOpportunity = linkedApplicationId === undefined ? linkedOpportunityId : undefined;
  const router = useRouter();
  const pathname = usePathname();
  const bothLinked = linkedApplicationId !== undefined && linkedOpportunityId !== undefined;
  useEffect(() => {
    if (bothLinked) dropQueryParam(router, pathname, "opportunity");
  }, [bothLinked, router, pathname]);
  const changeOpportunityOpen = useLinkedItem("opportunity", linkedOpportunity, {
    onOpen: (id) => {
      setOpportunityId(id);
      setOpportunityOpen(true);
      table.setTab("applications");
    },
    onOpenChange: setOpportunityOpen,
  });

  return (
    <div className="flex flex-col gap-6 md:gap-11">
      <h1 className="text-heading-lg font-medium text-gray-950">Applications</h1>
      <ErrorBoundary
        key={attempt}
        fallback={() => (
          <ApplicationsError
            onRetry={() => setAttempt((value) => value + 1)}
            onClear={() => {
              table.clearFilters();
              setAttempt((value) => value + 1);
            }}
          />
        )}
      >
        <ApplicationsContent table={table} linkedApplicationId={linkedApplicationId} />
      </ErrorBoundary>
      {opportunityId !== null && (
        <OpportunityModal
          opportunityId={opportunityId}
          open={opportunityOpen}
          onOpenChange={changeOpportunityOpen}
        />
      )}
    </div>
  );
}
