"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useMe } from "@/features/users/hooks/use-me";
import { COMPANY_ONBOARDING_START } from "../company/steps";

/** Never changes, so there is nothing to subscribe to. */
const subscribeToNothing = () => () => {};

/**
 * Sends an account that has not finished onboarding into it, and holds the
 * page until it knows whether to. Both roles are decided here rather than in a
 * gate each, so there is one answer to where an unfinished account belongs.
 *
 * It sits inside the app shell and holds only the page, not the sidebar: the
 * shell shows its own loading state, so a reload looks the same for every
 * role. The page is held rather than painted first because the redirect lands
 * a tick later, and a flash of a page the account doesn't belong on is worse
 * than a moment of empty content. The cost is that every page waits on one
 * profile read, which is subscribed after the first load.
 */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useMe();
  // False on the server and while hydrating, true after. The server can only
  // ever render "still loading", but by the time this tree hydrates the Convex
  // client may already hold the answer; branching on it then would render
  // different markup than the server sent and break hydration.
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );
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

  if (elsewhere) return <>{children}</>;
  // Everything below depends on Convex, which the server never has.
  if (!hydrated) return <Holding />;
  // A signed-out visitor is the page's own business, not onboarding's.
  if (me === null) return <>{children}</>;
  if (waiting || unfinished) return <Holding />;
  return <>{children}</>;
}

/** Empty page content held while the gate decides, beside the shell's own loading state. */
function Holding() {
  return <div aria-busy="true" className="flex-1" />;
}
