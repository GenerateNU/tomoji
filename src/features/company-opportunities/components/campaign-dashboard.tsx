"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { RiArrowLeftSLine, RiBriefcase4Line, RiGroupLine, RiLineChartLine } from "@remixicon/react";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CampaignActions } from "@/features/campaigns/components/campaign-actions";
import { useMe } from "@/features/users/hooks/use-me";
import { RequireAccount } from "@/features/users/components/require-account";
import { errorCode } from "@/lib/errors";
import { iconProps, type IconComponent } from "@/lib/icons";
import { isActivePath } from "@/lib/nav";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { CampaignOpportunities } from "./campaign-opportunities";

type Section = {
  label: string;
  icon: IconComponent;
  href?: (campaignId: string) => string;
};

// Sections without a page yet show as "coming soon".
const SECTIONS: Section[] = [
  {
    label: "Opportunities",
    icon: RiBriefcase4Line,
    href: (id) => `/campaigns/${id}`,
  },
  {
    label: "Creators",
    icon: RiGroupLine,
    href: (id) => `/campaigns/${id}/creators`,
  },
  { label: "Analytics", icon: RiLineChartLine },
];

function CampaignNav({
  campaignId,
  campaign,
  onRemoving,
}: {
  campaignId: string;
  campaign: Doc<"campaigns"> | undefined;
  onRemoving: (removing: boolean) => void;
}) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const me = useMe();
  const isAdmin = me?.synced === true && me.role === "company" && me.companyRole === "admin";
  const base = `/campaigns/${campaignId}`;
  return (
    <nav
      aria-label="Campaign"
      className="flex shrink-0 flex-col gap-4 border-gray-100 px-4 pt-6 max-md:border-b md:w-52 md:border-r md:px-3 md:py-8"
    >
      <Link
        href="/campaigns"
        className={cn(
          "flex w-fit items-center gap-0.5 rounded-xs text-body-sm text-gray-500 hover:text-gray-950",
          focusRing,
        )}
      >
        <RiArrowLeftSLine {...iconProps} />
        Campaigns
      </Link>
      {campaign === undefined ? (
        <Skeleton className="h-6 w-32" aria-label="Loading campaign" />
      ) : (
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 truncate px-2 text-body-lg font-medium text-gray-950">
            {campaign.title}
          </p>
          <CampaignActions
            campaign={campaign}
            isAdmin={isAdmin}
            onRemoved={() => router.replace("/campaigns")}
            onRemoving={onRemoving}
          />
        </div>
      )}
      <ul className="flex gap-1 overflow-x-auto max-md:-mx-4 max-md:px-4 max-md:pb-2 md:flex-col">
        {SECTIONS.map(({ label, icon: Icon, href }) => {
          const target = href?.(campaignId);
          // The campaign's own page is the parent of the others, so it only matches exactly.
          const active =
            target !== undefined &&
            (target === base ? pathname === base : isActivePath(pathname, target));
          return (
            <li key={label} className="shrink-0">
              {target === undefined ? (
                <span
                  aria-disabled="true"
                  title="Coming soon"
                  className="flex cursor-not-allowed items-center gap-2 rounded-sm px-2 py-1.5 text-body text-gray-400"
                >
                  <Icon {...iconProps} />
                  {label}
                  <span className="sr-only"> (coming soon)</span>
                </span>
              ) : (
                <Link
                  href={target}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-sm px-2 py-1.5 text-body",
                    active
                      ? "font-medium text-gray-950 md:border-l-2 md:border-blue-primary md:rounded-l-none"
                      : "text-gray-500 hover:text-gray-950",
                    focusRing,
                  )}
                >
                  <Icon {...iconProps} />
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The campaign's opportunities by status, for the workspace's default page. */
export function CampaignOpportunitiesSection({ campaignId }: { campaignId: string }) {
  const campaign = useQuery(api.campaigns.get, {
    campaignId: campaignId as Id<"campaigns">,
  });
  return (
    <CampaignOpportunities
      campaignId={campaignId as Id<"campaigns">}
      // Opportunities can only be added while the campaign takes them.
      canCreate={campaign !== undefined && campaign.status !== "closed"}
    />
  );
}

function WorkspaceFrame({
  campaignId,
  onRemoving,
  children,
}: {
  campaignId: string;
  onRemoving: (removing: boolean) => void;
  children: ReactNode;
}) {
  const campaign = useQuery(api.campaigns.get, {
    campaignId: campaignId as Id<"campaigns">,
  });
  return (
    <div className="flex w-full flex-col md:min-h-svh md:flex-row">
      <CampaignNav campaignId={campaignId} campaign={campaign} onRemoving={onRemoving} />
      {children}
    </div>
  );
}

function CampaignUnavailable({ missing, onRetry }: { missing: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-4 px-4 py-24 text-center sm:px-10 lg:px-16"
    >
      <h1 className="text-heading-sm text-gray-950">
        {missing ? "We couldn’t find this campaign" : "This campaign didn’t load"}
      </h1>
      <p className="text-body text-gray-500">
        {missing
          ? "It may have been removed, or it belongs to another company."
          : "Check your connection and try again."}
      </p>
      <div className="flex gap-3">
        {!missing && <Button onClick={onRetry}>Try again</Button>}
        <Button variant="secondary-subtle" render={<Link href="/campaigns" />} nativeButton={false}>
          Back to campaigns
        </Button>
      </div>
    </div>
  );
}

/**
 * One campaign's workspace: its name and sections down the side, with the
 * current section beside them. A bad or foreign id shows a not-found message
 * instead of taking the page down.
 */
export function CampaignWorkspace({
  campaignId,
  children,
}: {
  campaignId: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  return (
    <RequireAccount
      role="company"
      next={pathname ?? `/campaigns/${campaignId}`}
      wrongRole="A company account is required to view campaigns."
      loading="Loading campaign…"
      unsynced="We’re finishing setting up your account."
    >
      <GuardedWorkspace campaignId={campaignId}>{children}</GuardedWorkspace>
    </RequireAccount>
  );
}

function GuardedWorkspace({ campaignId, children }: { campaignId: string; children: ReactNode }) {
  // Remounting the boundary is what clears a failed read.
  const [attempt, setAttempt] = useState(0);
  // Deleting a draft makes its read fail before the redirect lands; that is not an error to show.
  const [removing, setRemoving] = useState(false);
  return (
    <ErrorBoundary
      key={attempt}
      fallback={(error) =>
        removing ? (
          <div
            role="status"
            className="flex flex-col items-start gap-4 px-4 py-24 sm:px-10 lg:px-16"
          >
            <Skeleton className="h-6 w-48" />
            <span className="sr-only">Removing campaign…</span>
            <Button
              variant="secondary-subtle"
              render={<Link href="/campaigns" />}
              nativeButton={false}
            >
              Back to campaigns
            </Button>
          </div>
        ) : (
          <CampaignUnavailable
            // An id that isn't a campaign id fails argument validation, which has no code.
            missing={errorCode(error) === "not_found" || errorCode(error) === null}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        )
      }
    >
      <WorkspaceFrame campaignId={campaignId} onRemoving={setRemoving}>
        {children}
      </WorkspaceFrame>
    </ErrorBoundary>
  );
}
