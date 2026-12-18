"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { RiCoupon3Line, RiEyeLine, RiGroupLine, RiWallet3Line } from "@remixicon/react";
import { useState } from "react";
import { StatTile } from "@/components/stat-tile";
import { Tag } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount } from "@/lib/count";
import { iconProps } from "@/lib/icons";
import { formatMoney } from "@/lib/money";
import { useCatalogOptions } from "../hooks/use-catalog-options";
import { useOpportunityStats, type OpportunityPerformance } from "../hooks/use-opportunity-stats";
import type { OpportunityInput } from "../lib/opportunity-form";
import { opportunityCountLabel, opportunityStatusLabel } from "../lib/opportunity-status";
import { OpportunityActions } from "./opportunity-actions";
import { OpportunityPreview } from "./opportunity-preview";

/** A campaign's opportunity as `opportunities.list` returns it. */
type CardOpportunity = Doc<"opportunities">;

/** An opportunity on its campaign's page. Drafts open in the editor. */
export function OpportunityCard({
  opportunity,
  performance,
  now,
  onOpen,
  onEdit,
}: {
  opportunity: CardOpportunity;
  /** The campaign's figures for this opportunity; undefined while they load. */
  performance: OpportunityPerformance | undefined;
  now: number;
  onOpen: (opportunityId: Id<"opportunities">) => void;
  onEdit: (opportunityId: Id<"opportunities">) => void;
}) {
  const isDraft = opportunity.status === "draft";
  const stats = useOpportunityStats(opportunity, performance);
  const status = opportunityStatusLabel(opportunity.status);
  const [previewing, setPreviewing] = useState(false);

  return (
    <article className="flex flex-col gap-4 rounded-lg bg-gray-0 p-5 shadow-card">
      <div className="flex items-start justify-between gap-3">
        {/* The hi-fi tags a paused or ended opportunity beside its title. */}
        <div className="flex min-h-7 min-w-0 items-center gap-2">
          <h3 className="min-w-0 truncate text-body-lg font-medium text-gray-950">
            {opportunity.title}
          </h3>
          {status && !isDraft && <Tag tone="neutral">{status}</Tag>}
        </div>
        <div className="-my-0.5 shrink-0">
          <OpportunityActions
            opportunity={opportunity}
            now={now}
            onEdit={onEdit}
            onPreview={() => setPreviewing(true)}
            placement="card"
          />
        </div>
      </div>

      {/* One line split by a rule, wrapping on a narrow card. */}
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-gray-500">
        {stats.applicants !== null && (
          <li className="flex items-center gap-1.5 after:ml-2.5 after:h-4 after:w-px after:bg-gray-100">
            <RiGroupLine {...iconProps} className="text-gray-400" />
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
          <RiCoupon3Line {...iconProps} className="text-gray-400" />
          <span>
            <span className="font-medium text-gray-950">{stats.spotsLeft}</span>
            <span className="font-medium text-gray-400">/{opportunity.maxSlots}</span> Spots left
          </span>
        </li>
      </ul>

      <div className="grid grid-cols-2 gap-3">
        <StatTile
          icon={<RiWallet3Line aria-hidden />}
          label="Spending"
          value={
            stats.performance === undefined ? (
              <Skeleton className="h-6 w-20" />
            ) : (
              formatMoney(stats.performance.spendCents)
            )
          }
        />
        <StatTile
          icon={<RiEyeLine aria-hidden />}
          label="Views"
          value={
            stats.performance === undefined ? (
              <Skeleton className="h-6 w-16" />
            ) : // Nothing measured yet; 0 would read as no one watching.
            stats.performance.views === 0 && stats.performance.postsWithoutMetrics > 0 ? (
              "—"
            ) : (
              formatCount(stats.performance.views)
            )
          }
        />
      </div>

      <Button
        variant="secondary-subtle"
        className="mt-auto w-full"
        aria-label={`${isDraft ? "Continue editing" : "View opportunity"}: ${opportunity.title}`}
        onClick={() => (isDraft ? onEdit(opportunity._id) : onOpen(opportunity._id))}
      >
        {isDraft ? "Continue editing" : "View opportunity"}
      </Button>
      {previewing && <CardPreview opportunity={opportunity} onClose={() => setPreviewing(false)} />}
    </article>
  );
}

/** What creators see; its assignments load only once it's asked for. */
function CardPreview({
  opportunity,
  onClose,
}: {
  opportunity: CardOpportunity;
  onClose: () => void;
}) {
  const catalog = useCatalogOptions();
  const deliverables = useQuery(api.deliverables.list, { opportunityId: opportunity._id });
  return (
    <OpportunityPreview
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      input={
        {
          ...opportunity,
          deliverables: (deliverables ?? []).map(({ title, description }) => ({
            title,
            description,
          })),
        } as OpportunityInput
      }
      catalog={catalog}
    />
  );
}
