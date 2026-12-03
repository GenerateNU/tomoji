"use client";

import { useSyncExternalStore } from "react";

type PanelState = {
  open: boolean;
  /** The panel's Unreads filter. */
  unreadOnly: boolean;
  /** Where focus returns on close when something other than the bell opened it. */
  opener: HTMLElement | null;
};

// One bell is mounted at a time (the page's top right on desktop, the top bar
// below md), so the panel's state lives here and other parts of the page, such
// as Home's "View all notifications", can open it.
let state: PanelState = { open: false, unreadOnly: false, opener: null };
const listeners = new Set<() => void>();

function update(changes: Partial<PanelState>) {
  state = { ...state, ...changes };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const notificationsPanel = {
  /** Opens the bell's panel, e.g. on the Unreads filter, returning focus to `opener` on close. */
  open({ unreadOnly, opener }: { unreadOnly?: boolean; opener?: HTMLElement | null } = {}) {
    update({
      open: true,
      opener: opener ?? null,
      ...(unreadOnly === undefined ? {} : { unreadOnly }),
    });
  },
  setOpen(open: boolean) {
    // The bell opened it, so focus goes back to the bell.
    update(open ? { open, opener: null } : { open });
  },
  setUnreadOnly(unreadOnly: boolean) {
    update({ unreadOnly });
  },
};

export function useNotificationsPanel(): PanelState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
