"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Spinner } from "@/components/spinner";
import { SignedOutNotice } from "@/features/auth/components/signed-out-notice";
import { useMe } from "@/features/users/hooks/use-me";
import { DescriptionStep } from "./description-step";
import { ProfilePhotoStep } from "./profile-photo-step";
import { companyStepPath, type CompanySlug } from "./steps";

function Loading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-gray-0">
      <Spinner size={32} label="Loading" />
    </div>
  );
}

/**
 * Loads the company once for whichever step is showing, so a founder who
 * leaves halfway and comes back sees what they already entered. Anyone who is
 * not an unfinished company belongs on the app's own pages.
 */
export function CompanyOnboardingFlow({ slug }: { slug: CompanySlug }) {
  const router = useRouter();
  const me = useMe();
  const isCompany = me?.synced === true && me.role === "company";
  const company = useQuery(api.companies.me, isCompany ? {} : "skip");

  const finished = company !== undefined && company.onboardingCompletedAt !== undefined;
  useEffect(() => {
    if (finished) router.replace("/");
  }, [finished, router]);

  // A creator reaching a company step has nothing to fill in here.
  const wrongRole = me?.synced === true && me.role !== "company";
  useEffect(() => {
    if (wrongRole) router.replace("/");
  }, [wrongRole, router]);

  if (me === null) return <SignedOutNotice next={companyStepPath(slug)} />;
  if (!isCompany || company === undefined || finished) return <Loading />;

  return (
    <>
      {slug === "description" && <DescriptionStep company={company} />}
      {slug === "profile-photo" && <ProfilePhotoStep company={company} />}
    </>
  );
}
