import { safeNext, withNext } from "./access";

/**
 * Why a token refresh failed: the WorkOS session is gone ("ended"), or we couldn't
 * tell because the refresh never got an answer ("unreachable").
 */
export type RefreshFailure = "ended" | "unreachable";

/**
 * The message AuthKit's token store throws when its server action reports that
 * WorkOS refused the refresh (`refreshAccessTokenAction` in
 * @workos-inc/authkit-nextjs). AuthKit gives no error code, so this string is the
 * only signal that the session itself ended. If an upgrade changes it, failures
 * fall back to "unreachable": the page keeps retrying and offers a sign-in link
 * instead of redirecting, so nobody is logged out by mistake.
 */
const AUTHKIT_REFRESH_REJECTED = "Failed to refresh access token";

/** How long to wait before retrying a refresh that couldn't reach the server. */
export const RECONNECT_DELAY_MS = 30_000;

/**
 * Only a refresh WorkOS actually refused counts as an ended session. Network
 * failures and server errors could clear up on their own, so they don't sign
 * anyone out.
 */
export function classifyRefreshFailure(error: unknown): RefreshFailure {
  return error instanceof Error && error.message === AUTHKIT_REFRESH_REJECTED
    ? "ended"
    : "unreachable";
}

/**
 * Refreshes that may fail in a row while the browser is online before the page
 * reloads. A failure that persists online is usually not the network: after a
 * deploy, Next.js changes server action IDs, so an open tab's AuthKit refresh
 * gets "Failed to find Server Action" until the page loads the new code.
 */
export const MAX_ONLINE_FAILURES = 3;

/** What to do about a failed refresh. */
export type RecoveryStep = "sign-in" | "wait" | "reload";

/**
 * `failuresOnline` counts the unreachable failures in a row while online,
 * this one included. Offline failures wait for the connection, however many
 * there are. A reload picks up the current deployment and lets the proxy keep
 * the user signed in or send them to /login.
 */
export function recoveryStep(
  error: unknown,
  { online, failuresOnline }: { online: boolean; failuresOnline: number },
): RecoveryStep {
  if (classifyRefreshFailure(error) === "ended") return "sign-in";
  if (online && failuresOnline >= MAX_ONLINE_FAILURES) return "reload";
  return "wait";
}

/** The login page, set to bring the user back to where they were. */
export function signInAgainPath(location: { pathname: string; search: string }): string {
  return withNext("/login", safeNext(location.pathname + location.search));
}
