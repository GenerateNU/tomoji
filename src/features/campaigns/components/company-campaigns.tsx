"use client";

import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import { RiAddLine, RiLayoutGridLine, RiListUnordered } from "@remixicon/react";
import { usePaginatedQuery, useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Spinner } from "@/components/spinner";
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
import { useMe } from "@/features/users/hooks/use-me";
import { formatMoney } from "@/lib/money";
import {
  CAMPAIGN_TABS,
  campaignCountLabel,
  campaignTiming,
  type CampaignTab,
} from "../lib/campaign-status";
import { useCampaignMetrics } from "../hooks/use-campaign-metrics";
import { mockAnalytics } from "../lib/mock-analytics";
import { CampaignCard } from "./campaign-card";
import { CreateCampaignModal } from "./create-campaign-modal";

const PAGE_SIZE = 12;
const number = new Intl.NumberFormat("en-US");
const CELL = "py-4 text-body";
const NUMBER_CELL = `${CELL} text-right`;
const HEAD = "text-body font-normal";

function CampaignRow({ campaign, now }: { campaign: Doc<"campaigns">; now: number }) {
  const isDraft = campaign.status === "draft";
  const metrics = useCampaignMetrics(campaign._id, isDraft);
  // NOT HOOKED UP YET: creators and posts are mock numbers.
  const { creators, posts } = isDraft ? { creators: 0, posts: 0 } : mockAnalytics(campaign._id);
  return (
    <TableRow className="relative cursor-pointer hover:bg-gray-50">
      <TableCell
        className={CELL}
        secondary={<span className="text-body-sm">{campaignTiming(campaign, now)}</span>}
        avatar={null}
      >
        <Link
          href={`/campaigns/${campaign._id}`}
          // Stretched over the row so the whole row is clickable.
          className="outline-none after:absolute after:inset-0 after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-blue-primary/40 focus-visible:after:ring-inset"
        >
          {campaign.title}
        </Link>
      </TableCell>
      <TableCell className={NUMBER_CELL}>{formatMoney(metrics?.spendCents ?? 0)}</TableCell>
      <TableCell className={NUMBER_CELL}>{number.format(metrics?.views ?? 0)}</TableCell>
      <TableCell className={NUMBER_CELL}>{creators}</TableCell>
      <TableCell className={NUMBER_CELL}>{posts}</TableCell>
    </TableRow>
  );
}

/** The company's campaigns by status, as cards or a table. `RequireAccount` has proven the role. */
export function CompanyCampaigns() {
  const me = useMe();
  const [tab, setTab] = useState<CampaignTab>("open");
  const [view, setView] = useState<"grid" | "list">("grid");
  // Read once so every card's relative creation or closure time agrees.
  const [now] = useState(() => Date.now());
  const { results, status, loadMore } = usePaginatedQuery(
    api.campaigns.list,
    { status: tab },
    { initialNumItems: PAGE_SIZE },
  );
  const counts = useQuery(api.campaigns.counts, {});
  const isAdmin = me?.synced === true && me.role === "company" && me.companyRole === "admin";
  const [creating, setCreating] = useState(useSearchParams().get("create") === "campaign");

  return (
    <div className="flex w-full flex-col gap-8 px-4 py-12 sm:px-10 lg:px-16 lg:py-16">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-heading-lg font-medium text-gray-950">Campaigns</h1>
        {isAdmin && (
          <Button onClick={() => setCreating(true)}>
            <RiAddLine aria-hidden />
            Create campaign
          </Button>
        )}
      </header>

      <Tabs value={tab} onValueChange={(next) => setTab(next as CampaignTab)} className="gap-6">
        <div className="flex items-end gap-4">
          <TabsList aria-label="Campaign status" className="overflow-x-auto">
            {CAMPAIGN_TABS.map(({ value, label }) => (
              <TabsTrigger key={value} value={value}>
                {label}
                {counts?.[value] && <TabsCount>{campaignCountLabel(counts[value])}</TabsCount>}
              </TabsTrigger>
            ))}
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
              aria-label="Loading campaigns"
              className="grid gap-4 md:grid-cols-2 lg:grid-cols-3"
            >
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} className="h-60 rounded-lg" />
              ))}
            </div>
          ) : results.length === 0 ? (
            <EmptyState className="py-24">No campaigns to show</EmptyState>
          ) : view === "grid" ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {results.map((campaign) => (
                <CampaignCard key={campaign._id} campaign={campaign} now={now} />
              ))}
            </div>
          ) : (
            <Table bare className="min-w-[640px]">
              <TableHeader>
                <TableHead className={`w-[40%] ${HEAD}`}>Name</TableHead>
                <TableHead className={`${HEAD} text-right`}>Spend</TableHead>
                <TableHead className={`${HEAD} text-right`}>Views</TableHead>
                <TableHead className={`${HEAD} text-right`}>Creators</TableHead>
                <TableHead className={`${HEAD} text-right`}>Posts</TableHead>
              </TableHeader>
              <TableBody>
                {results.map((campaign) => (
                  <CampaignRow key={campaign._id} campaign={campaign} now={now} />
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
              {status === "LoadingMore" ? (
                <Spinner size={16} label="Loading more" className="text-current" />
              ) : null}
              Load more
            </Button>
          )}
        </TabsContent>
      </Tabs>
      {isAdmin && <CreateCampaignModal open={creating} onOpenChange={setCreating} />}
    </div>
  );
}
