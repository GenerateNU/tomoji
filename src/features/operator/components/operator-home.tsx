"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  RiAuctionLine,
  RiBuilding2Line,
  RiCheckboxMultipleLine,
  RiSearchLine,
  RiUser3Line,
} from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState, type ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { Chart } from "@/components/charts/line-chart";
import { LegendItem } from "@/components/charts/legend";
import { StatTile } from "@/components/stat-tile";
import { Tag } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { iconProps } from "@/lib/icons";
import { useMe } from "@/features/users/hooks/use-me";
import { signupWindowStart, weekLabels } from "../lib/analytics";
import { formatCount } from "../lib/labels";
import { OperatorDisputesTable } from "./operator-disputes";
import { OperatorDisputeModal } from "./operator-dispute-modal";

const DISPUTES_ON_HOME = 5;
const COMPANIES_RANKED = 5;

/** A read that stopped at its cap is a floor, and the page should say so. */
function CappedNote({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-body-sm text-gray-500">
      {children}
    </p>
  );
}

function Section({
  title,
  addon,
  children,
}: {
  title: string;
  addon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-body-lg font-medium text-gray-950">{title}</h2>
        {addon}
      </div>
      {children}
    </section>
  );
}

/** The operator landing page: platform counts, the open dispute queue, and trends. */
export function OperatorHome() {
  const me = useMe();
  const overview = useQuery(api.operators.overview, {});
  // Fixed for the life of the page, so the query argument doesn't move under it.
  const [windowStart] = useState(() => signupWindowStart(Date.now()));
  const signups = useQuery(api.operators.signups, { from: windowStart });
  const activity = useQuery(api.operators.companiesByActivity, { limit: COMPANIES_RANKED });
  const [viewing, setViewing] = useState<Id<"disputes"> | null>(null);

  const tiles = [
    { key: "companies", label: "Companies", icon: <RiBuilding2Line {...iconProps} /> },
    { key: "activeCompanies", label: "Active companies", icon: <RiBuilding2Line {...iconProps} /> },
    { key: "activeCreators", label: "Active creators", icon: <RiUser3Line {...iconProps} /> },
    { key: "openDisputes", label: "Open disputes", icon: <RiAuctionLine {...iconProps} /> },
    { key: "openOpportunities", label: "Open briefs", icon: <RiSearchLine {...iconProps} /> },
    {
      key: "activeAssignments",
      label: "Active assignments",
      icon: <RiCheckboxMultipleLine {...iconProps} />,
    },
  ] as const;

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-heading-lg font-medium text-gray-950">
          {me?.synced && me.firstName ? `Welcome, ${me.firstName}` : "Welcome"}
        </h1>
        <p className="text-body-sm text-gray-500">How Ohani is doing today.</p>
      </header>

      <section aria-label="Platform totals" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((tile) =>
          overview === undefined ? (
            <Skeleton key={tile.key} className="h-[5.75rem] rounded" />
          ) : (
            <StatTile
              key={tile.key}
              label={tile.label}
              icon={tile.icon}
              value={formatCount(overview[tile.key])}
            />
          ),
        )}
        {overview === undefined && (
          <span role="status" className="sr-only">
            Loading platform totals…
          </span>
        )}
      </section>

      <Section
        title="Unresolved disputes"
        addon={
          overview && overview.openDisputes.value > 0 ? (
            <Tag tone="destructive">{formatCount(overview.openDisputes)} waiting</Tag>
          ) : null
        }
      >
        <OperatorDisputesTable
          status="open"
          label="Unresolved disputes"
          pageSize={DISPUTES_ON_HOME}
          onOpen={setViewing}
        />
      </Section>

      <div className="grid gap-8 xl:grid-cols-2">
        <Section title="Signups over time">
          {signups === undefined ? (
            <Skeleton className="h-64 w-full rounded" />
          ) : (
            <>
              <Chart
                className="rounded bg-gray-0 px-5 py-4 shadow-tile"
                aria-label="New creators and company users per week"
                values={signups.weeks.map((week) => week.creators)}
                compare={{
                  label: "Company users",
                  values: signups.weeks.map((week) => week.companyUsers),
                }}
                labels={weekLabels(signups.weeks)}
                seriesLabel="Creators"
                legend={
                  <>
                    <LegendItem>Creators</LegendItem>
                    <LegendItem variant="context">Company users</LegendItem>
                  </>
                }
              />
              {signups.isCapped && (
                <CappedNote>
                  More signups than this chart reads, so the later weeks are a lower bound.
                </CappedNote>
              )}
            </>
          )}
        </Section>

        <Section title="Companies by activity">
          {activity === undefined ? (
            <Skeleton className="h-64 w-full rounded" />
          ) : activity.companies.length === 0 ? (
            <p className="text-body-sm text-gray-500">
              No company has an assignment in flight right now.
            </p>
          ) : (
            <>
              <BarList
                aria-label="Companies ranked by active assignments"
                items={activity.companies.map((company) => ({
                  label: company.name,
                  value: company.activeAssignments,
                }))}
                seriesLabel="Active assignments"
              />
              {activity.isCapped && (
                <CappedNote>
                  More assignments in flight than this ranking reads; these counts are a lower
                  bound.
                </CappedNote>
              )}
            </>
          )}
        </Section>
      </div>

      <OperatorDisputeModal disputeId={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
