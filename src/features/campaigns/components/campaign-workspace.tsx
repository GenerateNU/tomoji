"use client";

import { api } from "@convex/_generated/api";
import type { Doc, Id } from "@convex/_generated/dataModel";
import {
  RiBriefcaseFill,
  RiBriefcaseLine,
  RiGroupLine,
  RiLineChartFill,
  RiLineChartLine,
} from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { RequireAccount } from "@/features/users/components/require-account";
import { useMe } from "@/features/users/hooks/use-me";
import { CampaignActions } from "./campaign-actions";
import { CampaignLiveModal } from "./campaign-live-modal";
import { errorCode } from "@/lib/errors";
import { iconProps, type IconComponent } from "@/lib/icons";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
type Section = {
  label: string;
  icon: IconComponent;
  activeIcon?: IconComponent;
  path?: ActiveSection;
};
type ActiveSection = "opportunities" | "creators" | "analytics";

/** Each section's URL; opportunities is the campaign's own page. */
function sectionHref(campaignId: string, section: ActiveSection) {
  return `/campaigns/${campaignId}${section === "opportunities" ? "" : `/${section}`}`;
}

const SECTIONS: Section[] = [
  {
    label: "Opportunities",
    icon: RiBriefcaseLine,
    activeIcon: RiBriefcaseFill,
    path: "opportunities",
  },
  { label: "Creators", icon: RiGroupLine, path: "creators" },
  {
    label: "Analytics",
    icon: RiLineChartLine,
    activeIcon: RiLineChartFill,
    path: "analytics",
  },
];

function CampaignNav({
  campaign,
  campaignId,
  section,
}: {
  campaign: Doc<"campaigns"> | undefined;
  campaignId: string;
  section: ActiveSection;
}) {
  const title = campaign?.title;
  const me = useMe();
  const isAdmin = me?.synced === true && me.role === "company" && me.companyRole === "admin";
  return (
    <nav
      aria-label="Campaign"
      className="flex shrink-0 flex-col gap-5 border-gray-100 bg-gray-10 px-4 pt-6 max-md:border-b md:sticky md:top-0 md:h-svh md:w-44 md:self-start md:overflow-y-auto md:px-2 md:py-6"
    >
      <div className="flex min-w-0 items-center justify-between gap-1 pr-0 pl-3">
        {title === undefined ? (
          <Skeleton className="h-6 w-24" aria-label="Loading campaign" />
        ) : (
          <p
            className="min-w-0 truncate text-body leading-[normal] font-medium text-gray-950"
            title={title}
          >
            {title}
          </p>
        )}
        {campaign !== undefined && <CampaignActions campaign={campaign} isAdmin={isAdmin} />}
      </div>
      <ul className="flex gap-1 overflow-x-auto max-md:-mx-4 max-md:px-4 max-md:pb-2 md:flex-col">
        {SECTIONS.map(({ label, icon, activeIcon, path }) => {
          const active = section === path;
          const Icon = active && activeIcon ? activeIcon : icon;
          return (
            <li key={label} className="shrink-0">
              {path ? (
                <Link
                  href={sectionHref(campaignId, path)}
                  aria-current={section === path ? "page" : undefined}
                  className={cn(
                    "group relative flex min-h-9.25 items-center gap-2 rounded-sm px-3 py-2 text-body leading-[normal]",
                    active
                      ? "font-medium text-gray-950 before:absolute before:inset-y-0 before:left-0 before:hidden before:w-0.75 before:bg-blue-primary md:before:block"
                      : "text-gray-700 hover:text-gray-950",
                    focusRing,
                  )}
                >
                  <Icon
                    {...iconProps}
                    className={cn("shrink-0", !active && "text-gray-500 group-hover:text-gray-700")}
                  />
                  {label}
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  title="Coming soon"
                  className="relative flex min-h-9.25 cursor-not-allowed items-center gap-2 rounded-sm px-3 py-2 text-body leading-[normal] text-gray-700"
                >
                  <Icon {...iconProps} className="shrink-0 text-gray-500" />
                  {label}
                  <span className="sr-only"> (coming soon)</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type WorkspaceProps = {
  campaignId: string;
  section: ActiveSection;
  children: (campaign: Doc<"campaigns">) => ReactNode;
};

function WorkspaceContent({ campaignId, section, children }: WorkspaceProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [intro, setIntro] = useState(
    section === "opportunities" && searchParams.get("created") === "1",
  );
  const campaign = useQuery(api.campaigns.get, {
    campaignId: campaignId as Id<"campaigns">,
  });
  return (
    <div
      data-slot="campaign-workspace"
      data-campaign-section={section}
      className="flex w-full min-w-0 flex-col md:min-h-svh md:flex-row"
    >
      <CampaignLiveModal
        title={campaign?.title}
        createHref={`/campaigns/${campaignId}/opportunities/new`}
        open={intro}
        onOpenChange={(open) => {
          setIntro(open);
          if (!open) router.replace(pathname);
        }}
      />
      <CampaignNav campaign={campaign} campaignId={campaignId} section={section} />
      <div className="relative flex min-w-0 flex-1 flex-col bg-gray-0 md:shadow-page">
        {campaign === undefined ? (
          <div
            className="min-w-0 flex-1 space-y-8 p-8 sm:p-16"
            role="status"
            aria-label="Loading campaign"
          >
            <Skeleton className="h-10 w-52" />
            <Skeleton className="h-40 w-full" />
            <span className="sr-only">Loading campaign…</span>
          </div>
        ) : (
          children(campaign)
        )}
      </div>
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
 * One campaign's workspace shared by opportunities, creators and analytics.
 * A bad or foreign id shows a not-found message
 * instead of taking the page down.
 */
export function CampaignWorkspace({ campaignId, section, children }: WorkspaceProps) {
  return (
    <RequireAccount
      role="company"
      next={sectionHref(campaignId, section)}
      wrongRole="A company account is required to view campaigns."
      loading="Loading campaign…"
      unsynced="We’re finishing setting up your account."
    >
      <GuardedWorkspace campaignId={campaignId} section={section}>
        {children}
      </GuardedWorkspace>
    </RequireAccount>
  );
}

function GuardedWorkspace({ campaignId, section, children }: WorkspaceProps) {
  // Remounting the boundary is what clears a failed read.
  const [attempt, setAttempt] = useState(0);
  return (
    <ErrorBoundary
      key={`${campaignId}:${attempt}`}
      fallback={(error) => (
        <CampaignUnavailable
          // An id that isn't a campaign id fails argument validation, which has no code.
          missing={errorCode(error) === "not_found" || errorCode(error) === null}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      )}
    >
      <WorkspaceContent campaignId={campaignId} section={section}>
        {children}
      </WorkspaceContent>
    </ErrorBoundary>
  );
}
