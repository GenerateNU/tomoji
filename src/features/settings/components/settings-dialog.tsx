"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "@convex/_generated/api";
import { RiCloseLine } from "@remixicon/react";
import { ErrorBoundary } from "@/components/error-boundary";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/features/company-opportunities/components/confirm-dialog";
import type { Me } from "@/features/users/hooks/use-me";
import { errorMessage } from "@/lib/errors";
import { iconProps } from "@/lib/icons";
import {
  SettingsSessionContext,
  type Drafts,
  type SettingsSession,
} from "../hooks/use-settings-session";
import type { SettingsTab } from "../lib/settings-tabs";
import { AccountPanel } from "./account-panel";
import { CompanyProfilePanel } from "./company-profile-panel";
import { SettingsNav } from "./settings-nav";
import { SettingsSkeleton } from "./settings-skeleton";
import { PaymentPanel } from "./payment-panel";
import { TeamPanel } from "./team-panel";

type CompanyMe = Extract<Me, { synced: true; role: "company" }>;

/**
 * The company user's settings, in a modal over the current page. Drafts are
 * held here so they survive tab switches; closing with unsaved changes asks
 * first.
 */
export function SettingsDialog({
  me,
  open,
  tab,
  onTabChange,
  onOpenChange,
  finalFocus,
}: {
  me: CompanyMe;
  open: boolean;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onOpenChange: (open: boolean) => void;
  finalFocus?: RefObject<HTMLElement | null>;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Closing is routed through the open session, which knows about unsaved changes.
  const closeHandler = useRef<() => void>(() => onOpenChange(false));
  const registerClose = useCallback((handler: () => void) => {
    closeHandler.current = handler;
  }, []);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeHandler.current();
      }}
    >
      <DialogContent
        initialFocus={headingRef}
        finalFocus={finalFocus}
        showCloseButton={false}
        className="flex h-[min(40rem,calc(100dvh-2rem))] max-w-[51.25rem] flex-col gap-0 overflow-hidden max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none md:rounded-2xl"
      >
        {open ? (
          <TooltipProvider>
            <SettingsSessionView
              me={me}
              tab={tab}
              onTabChange={onTabChange}
              onClose={() => onOpenChange(false)}
              headingRef={headingRef}
              registerClose={registerClose}
            />
          </TooltipProvider>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function SettingsSessionView(props: {
  me: CompanyMe;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  registerClose: (handler: () => void) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <ErrorBoundary
      key={attempt}
      fallback={(error) => (
        <div className="flex flex-col items-start gap-4 p-8">
          <DialogTitle className="sr-only">Settings</DialogTitle>
          <p role="alert" className="text-body text-gray-700">
            {errorMessage(error, {
              not_found: "Your settings are not available yet. Try again shortly.",
            })}
          </p>
          <Button variant="secondary-subtle" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </Button>
          <Button variant="secondary-ghost" onClick={props.onClose}>
            Close
          </Button>
        </div>
      )}
    >
      <SettingsSessionBody {...props} />
    </ErrorBoundary>
  );
}

function SettingsSessionBody({
  me,
  tab,
  onTabChange,
  onClose,
  headingRef,
  registerClose,
}: {
  me: CompanyMe;
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  onClose: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  registerClose: (handler: () => void) => void;
}) {
  const company = useQuery(api.companies.me, {});
  const [drafts, setDrafts] = useState<Drafts>({});
  const [dirtyTabs, setDirtyTabs] = useState<ReadonlySet<SettingsTab>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [discarding, setDiscarding] = useState(false);

  const setDraft = useCallback((key: keyof Drafts, value: string | undefined) => {
    setDrafts((current) => ({ ...current, [key]: value }));
  }, []);
  const reportDirty = useCallback((target: SettingsTab, dirty: boolean) => {
    setDirtyTabs((current) => {
      if (current.has(target) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(target);
      else next.delete(target);
      return next;
    });
  }, []);
  const reportBusy = useCallback((source: string, isBusy: boolean) => {
    setBusy((current) => {
      if (current.has(source) === isBusy) return current;
      const next = new Set(current);
      if (isBusy) next.add(source);
      else next.delete(source);
      return next;
    });
  }, []);

  // Moves focus to the new panel's heading so keyboard and screen reader users land on it.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [tab, headingRef]);

  // Escape, the backdrop, and the close button all arrive as a dialog dismissal.
  const requestClose = useCallback(() => {
    if (busy.size > 0) return;
    if (dirtyTabs.size > 0) setDiscarding(true);
    else onClose();
  }, [busy, dirtyTabs, onClose]);

  useEffect(() => {
    registerClose(requestClose);
    return () => registerClose(onClose);
  }, [registerClose, requestClose, onClose]);

  const session = useMemo<SettingsSession>(
    () => ({
      drafts,
      setDraft,
      reportDirty,
      reportBusy,
      headingRef,
      companyName: company?.name ?? "your company",
    }),
    [drafts, setDraft, reportDirty, reportBusy, headingRef, company?.name],
  );

  if (company === undefined) {
    return (
      <div className="p-8">
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <SettingsSkeleton label="Loading settings…" />
      </div>
    );
  }

  return (
    <SettingsSessionContext.Provider value={session}>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <SettingsNav
          tab={tab}
          onTabChange={onTabChange}
          disabled={busy.size > 0}
          companyName={company.name}
        />
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 md:p-8">
          {tab === "account" ? <AccountPanel me={me} companyName={company.name} /> : null}
          {tab === "company" ? <CompanyProfilePanel me={me} /> : null}
          {tab === "team" ? <TeamPanel me={me} companyName={company.name} /> : null}
          {tab === "payment" ? (
            <PaymentPanel me={me} hasUnsavedChanges={dirtyTabs.size > 0} />
          ) : null}
        </div>
      </div>
      <button
        type="button"
        aria-label="Close settings"
        onClick={requestClose}
        disabled={busy.size > 0}
        className="absolute top-1.5 right-1.5 flex size-11 md:top-[1.9375rem] md:right-[1.375rem] cursor-pointer items-center justify-center rounded text-gray-500 hover:text-gray-950 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-4 focus-visible:ring-blue-primary/25 focus-visible:outline-none"
      >
        <RiCloseLine {...iconProps} size={24} />
      </button>
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title="Discard changes?"
        description="You have unsaved changes. If you close settings now, they will be lost."
        confirmLabel="Discard"
        confirmVariant="destructive-subtle"
        pending={false}
        error={null}
        onConfirm={() => {
          setDiscarding(false);
          onClose();
        }}
      />
    </SettingsSessionContext.Provider>
  );
}
