"use client";

import type { Doc } from "@convex/_generated/dataModel";
import { RiEyeLine, RiWallet3Line } from "@remixicon/react";
import Link from "next/link";
import { StatTile } from "@/components/stat-tile";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { campaignStatusLabel, campaignTiming } from "../lib/campaign-status";
import { formatCount, mockAnalytics } from "../lib/mock-analytics";

/** A campaign in the company's list. Spend and views are mock data for now. */
export function CampaignCard({ campaign, now }: { campaign: Doc<"campaigns">; now: number }) {
  const stats = mockAnalytics(campaign._id);
  const isDraft = campaign.status === "draft";
  const status = campaign.status === "open" ? null : campaignStatusLabel(campaign.status);

  return (
    <article className="flex flex-col gap-4 rounded-lg bg-gray-0 p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="truncate text-body-lg font-medium text-gray-950">{campaign.title}</h3>
          <p className="text-body-sm text-gray-500">{campaignTiming(campaign, now)}</p>
        </div>
        {status && <Badge className="shrink-0">{status}</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <StatTile
          icon={<RiWallet3Line aria-hidden />}
          label="Total Spend"
          value={isDraft ? formatMoney(0) : formatMoney(stats.spendCents)}
        />
        <StatTile
          icon={<RiEyeLine aria-hidden />}
          label="Total Views"
          value={isDraft ? "0" : formatCount(stats.views)}
        />
      </div>
      <Link
        href={`/campaigns/${campaign._id}`}
        aria-label={`${isDraft ? "Continue editing" : "View campaign"}: ${campaign.title}`}
        className={cn(buttonVariants({ variant: "secondary-subtle" }), "w-full")}
      >
        {isDraft ? "Continue editing" : "View campaign"}
      </Link>
    </article>
  );
}
