"use client";

import { createContext, useContext, type RefObject } from "react";
import type { SettingsTab } from "../lib/settings-tabs";

export type Drafts = { name?: string; website?: string; description?: string };

/**
 * What the open settings dialog shares with its panels. Drafts live here, not
 * in the panels, so they survive tab switches; closing the dialog drops them.
 */
export type SettingsSession = {
  drafts: Drafts;
  setDraft: (key: keyof Drafts, value: string | undefined) => void;
  reportDirty: (tab: SettingsTab, dirty: boolean) => void;
  /** Blocks closing while something is saving or uploading. */
  reportBusy: (source: string, busy: boolean) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  companyName: string;
};

export const SettingsSessionContext = createContext<SettingsSession | null>(null);

export function useSettingsSession(): SettingsSession {
  const session = useContext(SettingsSessionContext);
  if (session === null) throw new Error("useSettingsSession needs a SettingsDialog");
  return session;
}
