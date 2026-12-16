"use client";

import { useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useSettingsSession } from "../hooks/use-settings-session";
import type { SettingsTab } from "../lib/settings-tabs";

/**
 * A panel's heading and body. When it has an `onSave`, the body is a form (so
 * Enter submits) and a Cancel / Save changes bar appears only while dirty.
 */
export function SettingsPanelFrame({
  tab,
  title,
  dirty = false,
  saving = false,
  error,
  onSave,
  onCancel,
  after,
  children,
}: {
  tab: SettingsTab;
  title: string;
  dirty?: boolean;
  saving?: boolean;
  error?: string | null;
  onSave?: () => void;
  onCancel?: () => void;
  /** Rendered after the body, outside the form. */
  after?: ReactNode;
  children: ReactNode;
}) {
  const { headingRef, reportDirty, reportBusy } = useSettingsSession();

  useEffect(() => {
    reportDirty(tab, dirty);
  }, [tab, dirty, reportDirty]);
  useEffect(() => {
    reportBusy(`save-${tab}`, saving);
    return () => reportBusy(`save-${tab}`, false);
  }, [tab, saving, reportBusy]);

  const body = (
    <div className="flex flex-col gap-6">
      {children}
      {error ? (
        <p role="alert" className="text-body-sm text-red-600">
          {error}
        </p>
      ) : null}
      {onSave && dirty ? (
        <div className="flex items-center justify-end gap-2.5">
          <Button type="button" variant="secondary-ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving} aria-busy={saving}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      ) : null}
    </div>
  );

  return (
    <section aria-labelledby={`settings-${tab}-title`} className="flex min-w-0 flex-col gap-6">
      <h2
        id={`settings-${tab}-title`}
        ref={headingRef}
        tabIndex={-1}
        className="pr-12 text-heading-sm font-medium text-gray-950 outline-none md:text-heading-lg"
      >
        {title}
      </h2>
      {onSave ? (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty && !saving) onSave();
          }}
        >
          {body}
        </form>
      ) : (
        body
      )}
      {after}
    </section>
  );
}
