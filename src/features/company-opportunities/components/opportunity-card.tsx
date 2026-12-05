"use client";

import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiCoupon3Line, RiEyeLine, RiUserLine, RiWallet3Line } from "@remixicon/react";
import { StatTile } from "@/components/stat-tile";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount } from "@/features/campaigns/lib/mock-analytics";
import { iconProps } from "@/lib/icons";
import { formatMoney } from "@/lib/money";
import { useOpportunityStats } from "../hooks/use-opportunity-stats";
import { opportunityCountLabel, opportunityTiming } from "../lib/opportunity-status";
import { OpportunityActions } from "./opportunity-actions";

type CardOpportunity = Pick<
  Doc<"opportunities">,
  "_id" | "_creationTime" | "title" | "status" | "deadline" | "maxSlots" | "numFilledSlots"
>;

/** An opportunity on its campaign's page. Drafts open in the editor. */
export function OpportunityCard({
  opportunity,
  now,
  onOpen,
  onEdit,
}: {
  opportunity: CardOpportunity;
  now: number;
  onOpen: (opportunityId: Id<"opportunities">) => void;
  onEdit: (opportunityId: Id<"opportunities">) => void;
}) {
  const isDraft = opportunity.status === "draft";
  const stats = useOpportunityStats(opportunity);

  return (
    <article className="flex flex-col gap-4 rounded-lg bg-gray-0 p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="truncate text-body-lg font-medium text-gray-950">{opportunity.title}</h3>
          <p className="text-body-sm text-gray-500">{opportunityTiming(opportunity, now)}</p>
        </div>
        <div className="shrink-0">
          <OpportunityActions opportunity={opportunity} now={now} onEdit={onEdit} />
        </div>
      </div>

      <ul className="flex flex-col gap-1 text-body-sm text-gray-500">
        {!(opportunity.status === "open" && stats.applicants?.value === 0) && (
          <li className="flex items-center gap-1.5">
            <RiUserLine {...iconProps} />
            {stats.applicants === undefined ? (
              <Skeleton className="h-4 w-20" aria-label="Loading applicants" />
            ) : (
              <span>
                <span className="font-medium text-gray-950">
                  {opportunityCountLabel(stats.applicants)}
                </span>{" "}
                {stats.applicants.value === 1 && !stats.applicants.capped
                  ? "Applicant"
                  : "Applicants"}
              </span>
            )}
          </li>
        )}
        <li className="flex items-center gap-1.5">
          <RiCoupon3Line {...iconProps} />
          <span>
            <span className="font-medium text-gray-950">{stats.spotsLeft}</span>/
            {opportunity.maxSlots} spots left
          </span>
        </li>
      </ul>

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          icon={<RiWallet3Line aria-hidden />}
          label="Spending"
          value={formatMoney(stats.spendCents)}
        />
        <StatTile icon={<RiEyeLine aria-hidden />} label="Views" value={formatCount(stats.views)} />
      </div>

      <Button
        variant="secondary-subtle"
        className="mt-auto w-full"
        aria-label={`${isDraft ? "Continue editing" : "View opportunity"}: ${opportunity.title}`}
        onClick={() => (isDraft ? onEdit(opportunity._id) : onOpen(opportunity._id))}
      >
        {isDraft ? "Continue editing" : "View opportunity"}
      </Button>
    </article>
  );
}
