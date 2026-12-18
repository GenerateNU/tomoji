"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiAddLine, RiArrowRightSLine, RiLayoutGridLine, RiListUnordered } from "@remixicon/react";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segment, SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCount } from "@/lib/count";
import { iconProps } from "@/lib/icons";
import { useOpportunityStats, type OpportunityPerformance } from "../hooks/use-opportunity-stats";
import {
  addOpportunityCounts,
  OPPORTUNITY_TABS,
  opportunityCountLabel,
  opportunityCreated,
  opportunityStatusLabel,
  type OpportunityTab,
} from "../lib/opportunity-status";
import { CompanyOpportunityModal } from "../modal/opportunity-modal";
import { CreateOpportunityModal } from "./create-opportunity-modal";
import { EditOpportunityModal } from "./edit-opportunity-modal";
import { OpportunityCard } from "./opportunity-card";

const PAGE_SIZE = 12;

/** Each tab's empty state, worded like the hi-fi's "No past opportunities". */
const EMPTY: Record<OpportunityTab, string> = {
  open: "No live opportunities",
  draft: "No draft opportunities",
  closed: "No past opportunities",
};

const CELL = "py-4 text-body";
const EMPTY_PERFORMANCE: OpportunityPerformance = {
  posts: 0,
  views: 0,
  postsWithoutMetrics: 0,
  spendCents: 0,
};

/** Holds a cell's height while the campaign's figures load. */
function Loading() {
  return <Skeleton className="h-4 w-10" />;
}

type RowOpportunity = Parameters<typeof OpportunityCard>[0]["opportunity"];

function OpportunityRow({
  opportunity,
  performance,
  now,
  onOpen,
  onEdit,
}: {
  opportunity: RowOpportunity;
  performance: OpportunityPerformance | undefined;
  now: number;
  onOpen: (opportunityId: Id<"opportunities">) => void;
  onEdit: (opportunityId: Id<"opportunities">) => void;
}) {
  const stats = useOpportunityStats(opportunity, performance);
  const status = opportunityStatusLabel(opportunity.status);
  const isDraft = opportunity.status === "draft";
  const open = () => (isDraft ? onEdit(opportunity._id) : onOpen(opportunity._id));
  return (
    <TableRow className="relative cursor-pointer hover:bg-gray-50">
      <TableCell
        className={CELL}
        secondary={
          <span className="text-body-sm">{opportunityCreated(opportunity._creationTime, now)}</span>
        }
        avatar={null}
      >
        <button
          type="button"
          onClick={open}
          aria-label={`${isDraft ? "Continue editing" : "View opportunity"}: ${opportunity.title}`}
          // Stretched over the row so the whole row is clickable.
          className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-blue-primary/40 focus-visible:after:ring-inset"
        >
          {opportunity.title}
        </button>
      </TableCell>
      <TableCell className={CELL}>{opportunity.numFilledSlots}</TableCell>
      <TableCell className={CELL}>
        {stats.performance === undefined ? <Loading /> : stats.performance.posts}
      </TableCell>
      <TableCell className={CELL}>
        {stats.performance === undefined ? <Loading /> : formatCount(stats.performance.views)}
      </TableCell>
      <TableCell className={CELL} type="custom">
        {status && <Badge>{status}</Badge>}
      </TableCell>
      <TableCell className={CELL} type="custom">
        <RiArrowRightSLine {...iconProps} className="text-gray-500" />
      </TableCell>
    </TableRow>
  );
}

/**
 * A campaign's opportunities by status, as cards or a table. Any company user
 * can add and manage them; the backend checks the campaign is theirs.
 */
export function CampaignOpportunities({
  campaignId,
  campaign,
}: {
  campaignId: Id<"campaigns">;
  /** Undefined while it loads. */
  campaign: Doc<"campaigns"> | undefined;
}) {
  // Opportunities can only be added while the campaign takes them.
  const canCreate = campaign !== undefined && campaign.status !== "closed";
  const [creating, setCreating] = useState(useSearchParams().get("create") === "opportunity");
  const [tab, setTab] = useState<OpportunityTab>("open");
  const [view, setView] = useState<"grid" | "list">("grid");
  // Read once so every card's "began N days ago" agrees.
  const [now] = useState(() => Date.now());
  const listed = usePaginatedQuery(
    api.opportunities.list,
    { campaignId, status: tab },
    { initialNumItems: PAGE_SIZE },
  );
  // Live lists paused opportunities too, after the live ones, as in the hi-fi.
  // They page in once the live ones run out, so the list reads in one order.
  const paused = usePaginatedQuery(
    api.opportunities.list,
    tab === "open" ? { campaignId, status: "paused" } : "skip",
    { initialNumItems: PAGE_SIZE },
  );
  const withPaused = tab === "open" && listed.status === "Exhausted";
  const results = withPaused ? [...listed.results, ...paused.results] : listed.results;
  const status = !withPaused
    ? listed.status
    : paused.status === "LoadingFirstPage"
      ? listed.results.length === 0
        ? "LoadingFirstPage"
        : "LoadingMore"
      : paused.status;
  const loadMore = withPaused ? paused.loadMore : listed.loadMore;
  const counts = useQuery(api.opportunities.counts, { campaignId });
  const stats = useQuery(api.opportunities.stats, { campaignId });
  const performance = useMemo(
    () => stats && new Map(stats.rows.map((row) => [row.opportunityId, row])),
    [stats],
  );
  // An opportunity with nothing on it yet has no row, which is a zero, not a wait.
  const performanceOf = (opportunityId: Id<"opportunities">) =>
    performance && (performance.get(opportunityId) ?? EMPTY_PERFORMANCE);
  const tabCount = (value: OpportunityTab) =>
    counts && (value === "open" ? addOpportunityCounts(counts.open, counts.paused) : counts[value]);
  const [editing, setEditing] = useState<Id<"opportunities"> | null>(null);
  const edit = (opportunityId: Id<"opportunities">) => setEditing(opportunityId);
  const editingTitle = results.find((opportunity) => opportunity._id === editing)?.title ?? "";
  // Kept after closing so the pop-up keeps its content while it animates out.
  const [viewing, setViewing] = useState<Id<"opportunities"> | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  const onOpen = (opportunityId: Id<"opportunities">) => {
    setViewing(opportunityId);
    setViewOpen(true);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-8 px-4 py-10 sm:px-10 lg:px-12 lg:py-12">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-heading-lg font-medium text-gray-950">Opportunities</h1>
        {canCreate && (
          <Button onClick={() => setCreating(true)}>
            <RiAddLine aria-hidden />
            Create New Opportunity
          </Button>
        )}
      </header>

      <Tabs value={tab} onValueChange={(next) => setTab(next as OpportunityTab)} className="gap-6">
        <div className="flex items-end gap-4">
          <TabsList aria-label="Opportunity status" className="overflow-x-auto">
            {OPPORTUNITY_TABS.map(({ value, label }) => {
              const count = tabCount(value);
              return (
                <TabsTrigger key={value} value={value}>
                  {label}
                  {count && <TabsCount>{opportunityCountLabel(count)}</TabsCount>}
                </TabsTrigger>
              );
            })}
          </TabsList>
          <SegmentedControl
            aria-label="View"
            value={view}
            onChange={(next) => setView(next as "grid" | "list")}
            className="mb-2 shrink-0"
          >
            <Segment value="grid" label="Grid view" icon={RiLayoutGridLine} />
            <Segment value="list" label="List view" icon={RiListUnordered} />
          </SegmentedControl>
        </div>

        <TabsContent value={tab} className="flex flex-col gap-6">
          {status === "LoadingFirstPage" ? (
            <div
              aria-busy="true"
              aria-label="Loading opportunities"
              className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
            >
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} className="h-80 rounded-lg" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <EmptyState className="py-24">{EMPTY[tab]}</EmptyState>
          ) : view === "grid" ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {results.map((opportunity) => (
                <OpportunityCard
                  key={opportunity._id}
                  opportunity={opportunity}
                  performance={performanceOf(opportunity._id)}
                  now={now}
                  onOpen={onOpen}
                  onEdit={edit}
                />
              ))}
            </div>
          ) : (
            <Table bare className="min-w-[640px]">
              <TableHeader>
                <TableHead className="w-[40%] text-body font-normal">Name</TableHead>
                <TableHead className="w-24 text-body font-normal">Creators</TableHead>
                <TableHead className="w-24 text-body font-normal">Posts</TableHead>
                <TableHead className="w-24 text-body font-normal">Views</TableHead>
                <TableHead className="w-28 text-body font-normal">Status</TableHead>
                <TableHead className="w-12 text-body font-normal">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableHeader>
              <TableBody>
                {results.map((opportunity) => (
                  <OpportunityRow
                    key={opportunity._id}
                    opportunity={opportunity}
                    performance={performanceOf(opportunity._id)}
                    now={now}
                    onOpen={onOpen}
                    onEdit={edit}
                  />
                ))}
              </TableBody>
            </Table>
          )}

          {(status === "CanLoadMore" || status === "LoadingMore") && (
            <Button
              variant="secondary-subtle"
              className="self-center"
              disabled={status === "LoadingMore"}
              onClick={() => loadMore(PAGE_SIZE)}
            >
              {status === "LoadingMore" ? "Loading…" : "Load more"}
            </Button>
          )}
        </TabsContent>
      </Tabs>

      <CompanyOpportunityModal
        opportunityId={viewing}
        open={viewOpen}
        onOpenChange={setViewOpen}
        onEdit={() => {
          // One dialog at a time: the editor replaces the pop-up.
          setViewOpen(false);
          setEditing(viewing);
        }}
      />
      {campaign && canCreate && (
        <CreateOpportunityModal
          campaign={campaign}
          open={creating}
          onOpenChange={setCreating}
          onView={onOpen}
        />
      )}
      <EditOpportunityModal
        opportunityId={editing}
        title={editingTitle}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}
