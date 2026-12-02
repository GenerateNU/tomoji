"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useMe } from "@/features/users/hooks/use-me";
import { GettingReady } from "../company/getting-ready";
import { COMPANY_ONBOARDING_START } from "../company/steps";

/**
 * Sends an account that has not finished onboarding into it, and holds the
 * page until it knows whether to. Both roles are decided here rather than in a
 * gate each, so there is one answer to where an unfinished account belongs.
 *
 * It holds rather than letting the page paint first: the redirect lands a tick
 * later, and a flash of someone else's home page is worse than a moment of the
 * screen they are about to see anyway. The cost is that every page waits on
 * one profile read, which is subscribed after the first load.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useMe();
  const isCreator = me?.synced === true && me.role === "creator";
  const isCompany = me?.synced === true && me.role === "company";

  const profile = useQuery(api.creators.me, isCreator ? {} : "skip");
  const company = useQuery(api.companies.me, isCompany ? {} : "skip");

  // Onboarding lives outside this layout, so nothing here can loop.
  const elsewhere = pathname.startsWith("/onboarding");
  const waiting =
    me === undefined ||
    (me !== null && !me.synced) ||
    (isCreator && profile === undefined) ||
    (isCompany && company === undefined);
  const unfinished =
    (profile !== undefined && profile.onboardingCompletedAt === undefined) ||
    (company !== undefined && company.onboardingCompletedAt === undefined);

  useEffect(() => {
    if (!unfinished || elsewhere) return;
    if (isCompany) {
      router.replace(COMPANY_ONBOARDING_START);
      return;
    }
    // X sends the creator back here rather than into the flow, so a finished
    // link resumes on the next step instead of the one they just completed.
    // Read from the URL directly: `useSearchParams` would force every page
    // under this layout behind a Suspense boundary just for a redirect.
    const linked = new URLSearchParams(window.location.search).get("x_link") === "connected";
    router.replace(linked ? "/onboarding/basic-info" : "/onboarding/connect-x");
  }, [unfinished, elsewhere, isCompany, router]);

  // A signed-out visitor is the page's own business, not onboarding's.
  if (me === null || elsewhere) return <>{children}</>;
  if (waiting || unfinished) return <GettingReady audience={isCompany ? "company" : "creator"} />;
  return <>{children}</>;
}
