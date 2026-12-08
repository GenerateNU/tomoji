import { safeNext, withNext } from "./access";

/**
 * Why a token refresh failed: the WorkOS session is gone ("ended"), or we couldn't
 * tell because the refresh never got an answer ("unreachable").
 */
export type RefreshFailure = "ended" | "unreachable";

/**
 * What a refresh failure looks like before the server has had its say.
 * "ask-server" means the error came back from AuthKit's own action, which says
 * nothing about why, so only a server-side retry can tell the two apart.
 */
export type RefreshVerdict = RefreshFailure | "ask-server";

/** What a server-side retry found: a working session, or why it failed. */
export type RefreshOutcome = { ok: true } | { ok: false; failure: RefreshFailure };

/**
 * The message AuthKit's token store throws for *every* failure its server
 * action saw (`refreshAccessTokenAction` in @workos-inc/authkit-nextjs flattens
 * them all to this string before rethrowing). A rate limit and a dead session
 * arrive identically, so this message alone can never end a session. Anything
 * else — a browser fetch failure, a stale server action after a deploy — never
 * reached WorkOS at all, so it is not evidence either.
 */
const AUTHKIT_REFRESH_REJECTED = "Failed to refresh access token";

/** How long to wait before retrying a refresh that couldn't reach the server. */
export const RECONNECT_DELAY_MS = 30_000;

/**
 * What the error alone can tell us. Nothing here ends a session on its own:
 * the one message that reaches WorkOS is ambiguous, and everything else is a
 * failure that could clear up by itself.
 */
export function classifyRefreshFailure(error: unknown): RefreshVerdict {
  return error instanceof Error && error.message === AUTHKIT_REFRESH_REJECTED
    ? "ask-server"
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
 * `failure` is the verdict after the server has been asked, where it had to be.
 * `failuresOnline` counts the unreachable failures in a row while online,
 * this one included. Offline failures wait for the connection, however many
 * there are. A reload picks up the current deployment and lets the proxy keep
 * the user signed in or send them to /login.
 */
export function recoveryStep(
  failure: RefreshFailure,
  { online, failuresOnline }: { online: boolean; failuresOnline: number },
): RecoveryStep {
  if (failure === "ended") return "sign-in";
  if (online && failuresOnline >= MAX_ONLINE_FAILURES) return "reload";
  return "wait";
}

/** The login page, set to bring the user back to where they were. */
export function signInAgainPath(location: { pathname: string; search: string }): string {
  return withNext("/login", safeNext(location.pathname + location.search));
}
