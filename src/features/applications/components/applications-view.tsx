"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMe } from "@/features/users/hooks/use-me";
import { dropQueryParam } from "@/hooks/use-linked-item";
import { RequireAccount } from "@/features/users/components/require-account";
import { ApplicationsPageSkeleton } from "./applications-page-skeleton";
import { CompanyApplications } from "./company-applications";
import { CreatorApplications } from "./creator-applications";
import type { CompanyApplicationTab } from "../lib/company-application-status";

/**
 * Picks the applications view for the signed-in user's role. A creator sees
 * the applications they sent; a company sees the ones it received.
 */
export function ApplicationsView({
  linkedApplicationId,
  linkedOpportunityId,
  companyTab,
}: {
  linkedApplicationId?: string;
  linkedOpportunityId?: string;
  /** The tab a company's view opens on; it starts on Applications otherwise. */
  companyTab?: CompanyApplicationTab;
}) {
  const me = useMe();
  const isCompany = me?.synced === true && me.role === "company";
  const router = useRouter();
  const pathname = usePathname();

  // The company view doesn't open a linked application yet (e.g. from
  // applicationOfferExpired), so drop the parameter rather than leave a link
  // that looks like it should.
  useEffect(() => {
    if (isCompany && linkedApplicationId !== undefined) {
      dropQueryParam(router, pathname, "application");
    }
  }, [isCompany, linkedApplicationId, router, pathname]);

  if (isCompany) {
    return (
      <RequireAccount
        role="company"
        next="/applications"
        fallback={<ApplicationsPageSkeleton />}
        loading="Loading applications…"
        wrongRole="This page lists a company's applications."
      >
        <CompanyApplications initialTab={companyTab} />
      </RequireAccount>
    );
  }

  return (
    <RequireAccount
      role="creator"
      next="/applications"
      fallback={<ApplicationsPageSkeleton />}
      loading="Loading applications…"
      wrongRole="This page lists a creator's own applications."
    >
      <CreatorApplications
        linkedApplicationId={linkedApplicationId}
        linkedOpportunityId={linkedOpportunityId}
      />
    </RequireAccount>
  );
}
