"use client";

import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiEyeLine, RiWallet3Line } from "@remixicon/react";
import Link from "next/link";
import { StatTile } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { campaignStatusLabel, campaignTiming } from "../lib/campaign-status";
import { formatCount, mockCampaignMetrics } from "../lib/mock-analytics";

/**
 * NOT HOOKED UP YET: returns mock numbers. The backend query `campaigns.metrics`
 * is built and tested, but views stay empty until the daily X sync is enabled
 * on the deployment. To connect it, replace the body with:
 *
 *   return useQuery(api.campaigns.metrics, isDraft ? "skip" : { campaignId });
 *
 * The loading, "—", and "not counted yet" states below already handle its results.
 */
function useCampaignMetrics(campaignId: Id<"campaigns">, isDraft: boolean) {
  // Drafts have no posts or payouts yet.
  return isDraft ? undefined : mockCampaignMetrics(campaignId);
}

/** A campaign in the company's list, with its views and spend (mock data for now). */
export function CampaignCard({ campaign, now }: { campaign: Doc<"campaigns">; now: number }) {
  const isDraft = campaign.status === "draft";
  const metrics = useCampaignMetrics(campaign._id, isDraft);
  const status = campaign.status === "open" ? null : campaignStatusLabel(campaign.status);
  const loading = !isDraft && metrics === undefined;
  const more = metrics?.isPartial ? "+" : "";
  const waiting = metrics?.postsWithoutMetrics ?? 0;

  return (
    <article className="flex flex-col gap-4 rounded-lg bg-gray-0 p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="truncate text-body-lg font-medium text-gray-950">{campaign.title}</h3>
          <p className="text-body-sm text-gray-500">{campaignTiming(campaign, now)}</p>
        </div>
        {status && <Badge className="shrink-0">{status}</Badge>}
      </div>
      <div className="flex flex-col gap-2">
        {loading ? (
          <div className="grid grid-cols-2 gap-3" role="status" aria-label="Loading metrics">
            <Skeleton className="h-23 rounded" />
            <Skeleton className="h-23 rounded" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <StatTile
              icon={<RiWallet3Line aria-hidden />}
              label="Total Spend"
              value={`${formatMoney(metrics?.spendCents ?? 0)}${more}`}
            />
            <StatTile
              icon={<RiEyeLine aria-hidden />}
              label="Total Views"
              value={
                // Nothing measured yet; 0 would read as no one watching.
                metrics && metrics.views === 0 && waiting > 0
                  ? "—"
                  : `${formatCount(metrics?.views ?? 0)}${more}`
              }
            />
          </div>
        )}
        {waiting > 0 && (
          <p className="text-body-xs text-gray-500">
            {waiting === 1 ? "1 new post isn’t" : `${waiting} new posts aren’t`} counted yet. Views
            from X update daily.
          </p>
        )}
      </div>
      <Link
        href={`/campaigns/${campaign._id}`}
        aria-label={`${isDraft ? "Continue editing" : "View campaign"}: ${campaign.title}`}
        className={cn(buttonVariants({ variant: "secondary-subtle" }), "mt-auto w-full")}
      >
        {isDraft ? "Continue editing" : "View campaign"}
      </Link>
    </article>
  );
}
