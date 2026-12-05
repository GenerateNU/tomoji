"use client";

import { useMe } from "@/features/users/hooks/use-me";
import { RequireAccount } from "@/features/users/components/require-account";
import { ApplicationsPageSkeleton } from "./applications-page-skeleton";
import { CompanyApplications } from "./company-applications";
import { CreatorApplications } from "./creator-applications";

/**
 * Picks the applications view for the signed-in user's role. A creator sees
 * the applications they sent; a company sees the ones it received.
 */
export function ApplicationsView({ linkedApplicationId }: { linkedApplicationId?: string }) {
  const me = useMe();
  const isCompany = me?.synced === true && me.role === "company";

  if (isCompany) {
    return (
      <RequireAccount
        role="company"
        next="/applications"
        fallback={<ApplicationsPageSkeleton />}
        loading="Loading applications…"
        wrongRole="This page lists a company's applications."
      >
        <CompanyApplications />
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
      <CreatorApplications linkedApplicationId={linkedApplicationId} />
    </RequireAccount>
  );
}
