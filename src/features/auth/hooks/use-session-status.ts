"use client";

import { createContext, useContext } from "react";

/**
 * Where the signed-in session stands, as the Convex auth adapter last saw it:
 * - `active`: tokens are refreshing normally (or nobody is signed in).
 * - `reconnecting`: a refresh couldn't reach the server; it retries when the
 *   browser comes back online, and on a timer.
 * - `ended`: WorkOS refused the refresh; the page is on its way to /login.
 *
 * Kept apart from the adapter, which imports `convex/react`, so components can
 * read it without pulling in the Convex client.
 */
export type SessionStatus = "active" | "reconnecting" | "ended";

export const SessionStatusContext = createContext<SessionStatus>("active");

export function useSessionStatus(): SessionStatus {
  return useContext(SessionStatusContext);
}
