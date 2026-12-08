"use server";

import { TokenRefreshError, refreshSession } from "@workos-inc/authkit-nextjs";
import type { RefreshOutcome } from "@/features/auth/lib/session-expiry";

/**
 * Retries the refresh on the server and reports what kind of failure it was.
 *
 * AuthKit's own `refreshAccessTokenAction` catches everything and returns one
 * string, so the browser cannot tell a rate limit from a session WorkOS has
 * finished with. `refreshSession` throws `TokenRefreshError` instead, which
 * carries the SDK's own transient/terminal call in `isTransient`.
 *
 * Asking again is safe: neither path clears the session cookie (only the proxy
 * does, on a terminal failure), and a refresh token that failed was never
 * spent, so the retry uses the one still in the cookie.
 */
export async function retryRefresh(): Promise<RefreshOutcome> {
  try {
    const { user } = await refreshSession();
    // No cookie left to refresh: there is no session to keep alive.
    return user ? { ok: true } : { ok: false, failure: "ended" };
  } catch (error) {
    // Anything that isn't AuthKit's own error never got a verdict from WorkOS.
    const transient = error instanceof TokenRefreshError ? error.isTransient : true;
    return { ok: false, failure: transient ? "unreachable" : "ended" };
  }
}
