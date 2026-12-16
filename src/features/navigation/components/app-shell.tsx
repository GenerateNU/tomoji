"use client";

import { Suspense, startTransition, useMemo, useRef, useState, type ReactNode } from "react";
import { useConvexAuth, type RequestForQueries } from "convex/react";
import { useQueries } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  RiCloseLine,
  RiGroupLine,
  RiLogoutBoxRLine,
  RiMenuLine,
  RiSettings3Line,
  RiUser3Line,
} from "@remixicon/react";
import { signOutAction } from "@/app/auth/actions";
import {
  AppSidebar,
  companyNavItems,
  creatorNavItems,
  operatorNavItems,
  type AccountMenuEntry,
  type NavEntry,
} from "@/components/app-sidebar";
import { ErrorBoundary } from "@/components/error-boundary";
import { Logo } from "@/components/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { DialogOverlay, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { SidebarPage } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { NotificationBell } from "@/features/notifications/components/notifications-panel";
import { ProfileDialog } from "@/features/profile/components/profile-dialog";
import { SettingsDialog } from "@/features/settings/components/settings-dialog";
import type { SettingsTab } from "@/features/settings/lib/settings-tabs";
import { useProfilePicture } from "@/features/profile/hooks/use-profile-picture";
import { useSessionStatus } from "@/features/auth/hooks/use-session-status";
import { signInAgainPath } from "@/features/auth/lib/session-expiry";
import { CompanyBrand } from "@/features/users/components/company-brand";
import type { Me } from "@/features/users/hooks/use-me";
import { useMediaQuery } from "@/hooks/use-media-query";
import { iconProps } from "@/lib/icons";
import { isActivePath } from "@/lib/nav";
import { focusRing } from "@/lib/styles";
import { cn } from "@/lib/utils";
import { useSidebarCollapsed } from "../hooks/use-sidebar-collapsed";

type SyncedMe = Extract<Me, { synced: true }>;

function navItemsFor(role: SyncedMe["role"]): readonly NavEntry<string>[] {
  if (role === "creator") return creatorNavItems;
  if (role === "company") return companyNavItems;
  return operatorNavItems;
}

/** "Linda A." from the account's names. */
function accountName({ firstName, lastName }: Pick<SyncedMe, "firstName" | "lastName">): string {
  const initial = lastName.trim().charAt(0);
  return initial ? `${firstName} ${initial.toUpperCase()}.` : firstName;
}

/** What the shell can show over the page, besides the page itself. */
type Overlay = { kind: "profile" } | { kind: "settings"; tab: SettingsTab } | null;

function accountItems(me: SyncedMe): AccountMenuEntry[] {
  return [
    // Company users open Settings in a modal instead, from the entries SyncedChrome adds.
    ...(me.role === "company"
      ? []
      : [
          {
            kind: "link",
            id: "settings",
            label: "Settings",
            icon: RiSettings3Line,
            href: "/settings",
          },
        ]),
    { kind: "separator", id: "separator" },
    {
      kind: "action",
      id: "sign-out",
      label: "Sign out",
      icon: RiLogoutBoxRLine,
      onSelect: () => startTransition(() => signOutAction()),
    },
  ] as AccountMenuEntry[];
}

/**
 * The logo with one thing to do beside it, used wherever the full sidebar
 * can't be: while the account loads, when signed out, and if the shell errors.
 * A top bar on narrow screens and a slim column from md up.
 */
function PlainChrome({ children }: { children?: ReactNode }) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-gray-100 bg-gray-10 px-4 md:h-auto md:min-h-svh md:w-50 md:flex-col md:items-stretch md:justify-start md:gap-6 md:border-r md:border-b-0 md:px-5 md:py-6">
      <Link href="/" aria-label="ohani home" className={cn("w-fit rounded-xs", focusRing)}>
        <Logo size={16} />
      </Link>
      {children}
    </header>
  );
}

/**
 * The shell only renders on signed-in pages, so an empty account here means the
 * session was lost after the page loaded. ConvexAuthProvider is already
 * redirecting or retrying; this says which, and offers a way out.
 */
function SessionLost() {
  const status = useSessionStatus();
  if (status === "reconnecting") {
    return (
      <p role="status" className="text-sm text-gray-500">
        Reconnecting…
      </p>
    );
  }
  return (
    <div className="flex items-center gap-3 md:flex-col md:items-start">
      <p role="status" className="text-sm text-gray-500">
        Your session ended.
      </p>
      <Link
        href="/login"
        className={cn(buttonVariants({ size: "sm" }), "w-fit")}
        onClick={(event) => {
          // A full page load with the current page as `next`, so the user comes back here.
          event.preventDefault();
          window.location.assign(signInAgainPath(window.location));
        }}
      >
        Sign in again
      </Link>
    </div>
  );
}

function SignOutButton() {
  return (
    <Button
      type="button"
      variant="secondary-subtle"
      size="sm"
      onClick={() => startTransition(() => signOutAction())}
    >
      Sign out
    </Button>
  );
}

/** Role-specific navigation with company notifications scoped to the current membership. */
function SyncedChrome({ me }: { me: SyncedMe }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  // The campaign panel supplies secondary navigation without changing the saved global preference.
  const campaignWorkspace =
    me.role === "company" &&
    /^\/campaigns\/(?!new(?:\/|$))[^/]+(?:\/(?:analytics|creators))?\/?$/.test(pathname);
  const sidebarCollapsed = campaignWorkspace || collapsed;
  const isDesktop = useMediaQuery("(min-width: 768px)");
  // The drawer remembers the page it was opened on, so navigating closes it.
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const drawerOpen = drawerPath === pathname && !isDesktop;
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const overlayTrigger = useRef<HTMLElement | null>(null);
  const searchParams = useSearchParams();
  const [selectedOverlay, setOverlay] = useState<Overlay | undefined>();
  // Stripe returns to the original page with the Payment panel restored.
  // An explicit close (null) overrides the return URL until this shell unmounts.
  const overlay =
    selectedOverlay === undefined &&
    me.role === "company" &&
    searchParams.get("modal") === "settings/payment"
      ? { kind: "settings" as const, tab: "payment" as const }
      : selectedOverlay;
  // Shared: the shell's avatar and the one inside the profile panel are the same image.
  const picture = useProfilePicture(me.profilePictureMediaId ?? undefined, { shared: true });

  function openOverlay(next: NonNullable<Overlay>, trigger: HTMLButtonElement | null) {
    // The mobile account trigger unmounts with its drawer; return to navigation instead.
    overlayTrigger.current = isDesktop ? trigger : navigationTrigger.current;
    setDrawerPath(null);
    setOverlay(next);
  }

  const items = navItemsFor(me.role);
  const activeId = items.find((item) => item.href && isActivePath(pathname, item.href))?.id;
  const account = {
    name: accountName(me),
    avatarSrc: picture.url,
    email: me.email,
    items: [
      ...(me.role === "creator"
        ? [
            {
              kind: "action" as const,
              id: "profile",
              label: "Profile",
              icon: RiUser3Line,
              onSelect: (trigger: HTMLButtonElement | null) =>
                openOverlay({ kind: "profile" }, trigger),
            },
          ]
        : []),
      ...(me.role === "company"
        ? [
            {
              kind: "action" as const,
              id: "team",
              label: "Team",
              icon: RiGroupLine,
              onSelect: (trigger: HTMLButtonElement | null) =>
                openOverlay({ kind: "settings", tab: "team" }, trigger),
            },
            {
              kind: "action" as const,
              id: "settings",
              label: "Settings",
              icon: RiSettings3Line,
              onSelect: (trigger: HTMLButtonElement | null) =>
                openOverlay({ kind: "settings", tab: "account" }, trigger),
            },
          ]
        : []),
      ...accountItems(me),
    ],
  };

  return (
    <>
      <div className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-gray-100 bg-gray-10 px-4 md:hidden">
        <Link
          href="/"
          aria-label={me.role === "company" ? "Company home" : "ohani home"}
          className={cn("min-w-0 rounded-xs", focusRing)}
        >
          {me.role === "company" ? <CompanyBrand /> : <Logo size={16} />}
        </Link>
        <div className="flex items-center gap-1">
          {/* Home only, and one bell at a time; from md up it sits at the page's top right instead. */}
          {!isDesktop && pathname === "/" && (
            <NotificationBell
              key={me.role === "company" ? `${me.userId}:${me.orgId}` : me.userId}
              company={me.role === "company"}
            />
          )}
          <button
            ref={navigationTrigger}
            type="button"
            aria-label="Open navigation"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerPath(pathname)}
            className={cn(
              "-mr-2 flex size-11 cursor-pointer items-center justify-center rounded text-gray-950 transition-colors hover:bg-gray-50",
              focusRing,
            )}
          >
            <RiMenuLine {...iconProps} size={20} />
          </button>
        </div>
      </div>

      <div className="sticky top-0 hidden h-svh shrink-0 md:block">
        <AppSidebar
          items={items}
          activeId={activeId}
          account={account}
          collapsed={sidebarCollapsed}
          showToggle={!campaignWorkspace}
          onCollapsedChange={setCollapsed}
          logoHref="/"
          brand={me.role === "company" ? <CompanyBrand collapsed={sidebarCollapsed} /> : undefined}
        />
      </div>

      <DialogPrimitive.Root
        open={drawerOpen}
        onOpenChange={(open) => setDrawerPath(open ? pathname : null)}
      >
        <DialogPortal>
          <DialogOverlay className="transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
          <DialogPrimitive.Popup
            finalFocus={overlay ? false : undefined}
            data-slot="navigation-drawer"
            className="fixed inset-y-0 left-0 z-50 w-[min(85vw,280px)] bg-gray-10 text-gray-950 shadow-overlay outline-none transition-transform duration-200 ease-out data-ending-style:-translate-x-full data-starting-style:-translate-x-full motion-reduce:transition-none"
          >
            <DialogTitle className="sr-only">Navigation</DialogTitle>
            <DialogPrimitive.Close
              aria-label="Close navigation"
              className={cn(
                "absolute top-2 right-2 z-10 flex size-11 cursor-pointer items-center justify-center rounded text-gray-500 transition-colors hover:text-gray-950",
                focusRing,
              )}
            >
              <RiCloseLine {...iconProps} size={20} />
            </DialogPrimitive.Close>
            <AppSidebar
              items={items}
              activeId={activeId}
              account={account}
              collapsed={false}
              showToggle={false}
              logoHref="/"
              brand={me.role === "company" ? <CompanyBrand /> : undefined}
              onNavigate={() => setDrawerPath(null)}
              className="w-full"
            />
          </DialogPrimitive.Popup>
        </DialogPortal>
      </DialogPrimitive.Root>
      <ProfileDialog
        open={overlay?.kind === "profile"}
        onOpenChange={(open) => setOverlay(open ? { kind: "profile" } : null)}
        finalFocus={overlayTrigger}
      />
      {me.role === "company" && (
        <SettingsDialog
          me={me}
          open={overlay?.kind === "settings"}
          tab={overlay?.kind === "settings" ? overlay.tab : "account"}
          onTabChange={(tab) => setOverlay({ kind: "settings", tab })}
          onOpenChange={(open) => {
            if (!open) {
              setOverlay(null);
              const url = new URL(window.location.href);
              if (url.searchParams.get("modal") === "settings/payment") {
                url.searchParams.delete("modal");
                url.searchParams.delete("stripe");
                window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
              }
            }
          }}
          finalFocus={overlayTrigger}
        />
      )}
    </>
  );
}

/** Keep shell queries recoverable without throwing outside a page's error boundary. */
function useShellAccount() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const queries = useMemo(
    (): RequestForQueries =>
      !isLoading && isAuthenticated ? { me: { query: api.users.me, args: {} } } : {},
    [isAuthenticated, isLoading],
  );
  const { me }: { me?: Me | Error } = useQueries(queries);
  if (isLoading) return undefined;
  if (!isAuthenticated) return null;
  return me;
}

function ShellChrome() {
  const me = useShellAccount();

  if (me === undefined) {
    return (
      <PlainChrome>
        <div aria-hidden className="hidden flex-col gap-3 md:flex">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-5 w-full" />
          ))}
        </div>
        <span role="status" className="sr-only">
          Loading navigation…
        </span>
      </PlainChrome>
    );
  }
  if (me === null) {
    return (
      <PlainChrome>
        <SessionLost />
      </PlainChrome>
    );
  }
  if (me instanceof Error || !me.synced) {
    return (
      <PlainChrome>
        <SignOutButton />
      </PlainChrome>
    );
  }
  return <SyncedChrome me={me} />;
}

/**
 * The notifications bell at the page's top right, level with the page title, as
 * in the design. Only on the home page, and desktop only: below md it lives in
 * the top bar beside the menu.
 */
function PageBell() {
  const me = useShellAccount();
  const pathname = usePathname();
  const isDesktop = useMediaQuery("(min-width: 768px)");
  if (!isDesktop || me instanceof Error || !me?.synced || pathname !== "/") return null;
  return (
    <div
      className={cn(
        "absolute top-8 right-8 z-20 md:top-11",
        me.role === "company" && "md:top-14 md:right-16",
      )}
    >
      <NotificationBell
        key={me.role === "company" ? `${me.userId}:${me.orgId}` : me.userId}
        company={me.role === "company"}
      />
    </div>
  );
}

/**
 * The signed-in layout: a sidebar beside the page on md and up, and a top bar
 * with a navigation drawer below it. The sidebar sits in its own error
 * boundary, because a failed account read there would otherwise take down
 * every page with it.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col md:flex-row md:has-[[data-slot=campaign-workspace]]:[&_[data-sidebar]]:border-r md:has-[[data-slot=campaign-workspace]]:[&_[data-sidebar]]:border-gray-50">
      <ErrorBoundary
        fallback={() => (
          <PlainChrome>
            <SignOutButton />
          </PlainChrome>
        )}
      >
        <Suspense fallback={<PlainChrome />}>
          <ShellChrome />
        </Suspense>
      </ErrorBoundary>
      <SidebarPage className="flex min-w-0 flex-1 flex-col md:has-[[data-slot=campaign-workspace]]:shadow-none">
        <PageBell />
        {children}
      </SidebarPage>
    </div>
  );
}
