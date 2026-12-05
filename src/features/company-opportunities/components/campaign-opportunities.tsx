"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiAddLine, RiLayoutGridLine, RiListUnordered } from "@remixicon/react";
import { usePaginatedQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
import { PerformanceCard } from "@/features/campaigns/components/performance-card";
import { formatCompensation } from "@/lib/money";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import {
  OPPORTUNITY_TABS,
  opportunityTiming,
  type OpportunityTab,
} from "../lib/opportunity-status";
import { CompanyOpportunityModal } from "../modal/opportunity-modal";
import { CreateOpportunityModal } from "./create-opportunity-modal";
import { EditOpportunityModal } from "./edit-opportunity-modal";
import { OpportunityActions } from "./opportunity-actions";

const PAGE_SIZE = 12;
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

const EMPTY_COPY: Record<OpportunityTab, string> = {
  open: "No live opportunities yet",
  draft: "No draft opportunities",
  paused: "No paused opportunities",
  closed: "No ended opportunities",
};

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
  const { results, status, loadMore } = usePaginatedQuery(
    api.opportunities.list,
    { campaignId, status: tab },
    { initialNumItems: PAGE_SIZE },
  );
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
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-lg font-medium text-gray-950">Opportunities</h1>
        <p className="text-body text-gray-500">Manage and track your campaign’s opportunities</p>
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          aria-label="Opportunity status"
          value={tab}
          onChange={(next) => setTab(next as OpportunityTab)}
        >
          {OPPORTUNITY_TABS.map(({ value, label }) => (
            <Segment key={value} value={value} label={label} />
          ))}
        </SegmentedControl>
        <SegmentedControl
          aria-label="View"
          value={view}
          onChange={(next) => setView(next as "grid" | "list")}
        >
          <Segment value="grid" label="Grid view" icon={RiLayoutGridLine} />
          <Segment value="list" label="List view" icon={RiListUnordered} />
        </SegmentedControl>
        {canCreate && (
          <Button className="sm:ml-auto" onClick={() => setCreating(true)}>
            <RiAddLine aria-hidden />
            Create New Opportunity
          </Button>
        )}
      </div>

      {status === "LoadingFirstPage" ? (
        <div
          aria-busy="true"
          aria-label="Loading opportunities"
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4"
        >
          {[0, 1].map((key) => (
            <Skeleton key={key} className="h-72 rounded-lg" />
          ))}
        </div>
      ) : results.length === 0 ? (
        <EmptyState className="flex flex-col items-center gap-4 py-24">
          <span>{EMPTY_COPY[tab]}</span>
          {canCreate && tab === "open" && (
            <Button variant="secondary-subtle" onClick={() => setCreating(true)}>
              Create your first opportunity
            </Button>
          )}
        </EmptyState>
      ) : view === "grid" ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-4">
          {results.map((opportunity) => (
            <PerformanceCard
              key={opportunity._id}
              id={opportunity._id}
              title={opportunity.title}
              subtitle={opportunityTiming(opportunity, now)}
              onOpen={() => onOpen(opportunity._id)}
              menu={
                <div className="flex items-center gap-2">
                  {opportunity.status === "paused" && <Badge>Paused</Badge>}
                  <OpportunityActions opportunity={opportunity} now={now} onEdit={edit} />
                </div>
              }
            />
          ))}
        </div>
      ) : (
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableHead className="w-[40%]">Opportunity</TableHead>
            <TableHead className="w-40">Deadline</TableHead>
            <TableHead className="w-28">Slots</TableHead>
            <TableHead className="w-40">Pay</TableHead>
            <TableHead className="w-12">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableHeader>
          <TableBody>
            {results.map((opportunity) => (
              <TableRow key={opportunity._id}>
                <TableCell secondary={opportunityTiming(opportunity, now)} avatar={null}>
                  <button
                    type="button"
                    onClick={() => onOpen(opportunity._id)}
                    className={cn("rounded-xs text-left hover:underline", focusRing)}
                  >
                    {opportunity.title}
                  </button>
                </TableCell>
                <TableCell>{date.format(opportunity.deadline)}</TableCell>
                <TableCell>
                  {opportunity.numFilledSlots}/{opportunity.maxSlots}
                </TableCell>
                <TableCell>{formatCompensation(opportunity, { variant: "compact" })}</TableCell>
                <TableCell type="custom">
                  <OpportunityActions opportunity={opportunity} now={now} onEdit={edit} />
                </TableCell>
              </TableRow>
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
