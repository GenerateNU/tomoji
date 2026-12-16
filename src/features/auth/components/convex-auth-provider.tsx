"use client";

import { useAccessToken, useAuth } from "@workos-inc/authkit-nextjs/components";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { retryRefresh } from "@/app/auth/session";
import { SessionStatusContext, type SessionStatus } from "../hooks/use-session-status";
import {
  RECONNECT_DELAY_MS,
  classifyRefreshFailure,
  recoveryStep,
  signInAgainPath,
  type RefreshFailure,
} from "../lib/session-expiry";

/**
 * What the failure really was. AuthKit reports a rate limit and a session it
 * has finished with the same way, so that case is settled by retrying on the
 * server, where the SDK's own verdict survives. A retry that works means the
 * trouble has passed.
 */
async function diagnose(error: unknown): Promise<RefreshFailure | "recovered"> {
  if (classifyRefreshFailure(error) === "unreachable") return "unreachable";
  try {
    const outcome = await retryRefresh();
    return outcome.ok ? "recovered" : outcome.failure;
  } catch {
    // The retry never landed, which says nothing about the session.
    return "unreachable";
  }
}

type Recovery = {
  /** Bumped to make Convex fetch a token again after an unreachable refresh. */
  attempt: number;
  onToken: () => void;
  /** `attempt` is the retry the failure belongs to, so one failure seen twice counts once. */
  onRefreshFailed: (error: unknown, attempt: number) => void;
};

const RecoveryContext = createContext<Recovery | null>(null);

/**
 * Convex's `useAuth` adapter for AuthKit. ConvexProviderWithAuth calls it with no
 * arguments, so the recovery callbacks arrive through context.
 */
function useAuthFromWorkOS() {
  const recovery = useContext(RecoveryContext);
  if (!recovery) throw new Error("useAuthFromWorkOS must be used inside ConvexAuthProvider");
  const { attempt, onToken, onRefreshFailed } = recovery;
  const { user, sessionId, loading: userLoading } = useAuth();
  const { getAccessToken, refresh } = useAccessToken();
  const userId = user?.id ?? null;
  const tokenSession = useRef(sessionId);

  // A new function identity makes ConvexProviderWithAuth call setAuth again,
  // which is how a retry (a new `attempt`) fetches a fresh token.
  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      try {
        const stale = forceRefreshToken || sessionId !== tokenSession.current;
        tokenSession.current = sessionId;
        const token = stale ? await refresh() : await getAccessToken();
        onToken();
        return token ?? null;
      } catch (error) {
        // AuthKit only throws here while it still has a user, so the user was
        // signed in and lost the session.
        onRefreshFailed(error, attempt);
        return null;
      }
    },
    [getAccessToken, refresh, sessionId, onToken, onRefreshFailed, attempt],
  );

  return useMemo(
    () => ({
      isLoading: userLoading,
      isAuthenticated: userId !== null,
      fetchAccessToken,
    }),
    [userLoading, userId, fetchAccessToken],
  );
}

/**
 * Connects Convex to the AuthKit session and recovers when a token refresh
 * fails. A session WorkOS has finished with sends the user to /login, set to
 * bring them back here. A failure that could pass — no connection, a rate
 * limit, a server error — never signs anyone out: it retries when the browser
 * comes back online and every RECONNECT_DELAY_MS, and if refreshes keep
 * failing while online the page reloads (see MAX_ONLINE_FAILURES). Which of
 * the two it was comes from `diagnose`, not from the error's message.
 * Components read the result with `useSessionStatus`.
 */
export function ConvexAuthProvider({
  client,
  children,
}: {
  client: ConvexReactClient;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<SessionStatus>("active");
  const [attempt, setAttempt] = useState(0);
  // Several queries can fail at once; only the first may start the redirect.
  const redirecting = useRef(false);
  // Unreachable failures in a row while online, counted once per retry attempt.
  const onlineFailures = useRef({ count: 0, lastAttempt: -1 });

  useEffect(() => {
    if (status !== "reconnecting") return;
    const retry = () => setAttempt((value) => value + 1);
    const timer = window.setTimeout(retry, RECONNECT_DELAY_MS);
    window.addEventListener("online", retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [status, attempt]);

  const onToken = useCallback(() => {
    onlineFailures.current.count = 0;
    if (!redirecting.current) setStatus("active");
  }, []);

  const recover = useCallback(async (error: unknown, failedAttempt: number) => {
    const online = navigator.onLine;
    const failures = onlineFailures.current;
    if (!online) {
      failures.count = 0;
    } else if (failures.lastAttempt !== failedAttempt) {
      failures.lastAttempt = failedAttempt;
      failures.count += 1;
    }
    const failure = await diagnose(error);
    if (redirecting.current) return;
    if (failure === "recovered") {
      // The server holds a working session again, so send Convex back for a token.
      failures.count = 0;
      setStatus("active");
      setAttempt((value) => value + 1);
      return;
    }
    const step = recoveryStep(failure, { online, failuresOnline: failures.count });
    if (step === "wait") {
      setStatus("reconnecting");
      return;
    }
    redirecting.current = true;
    if (step === "reload") {
      console.warn("Token refresh keeps failing while online; reloading the page.", error);
      window.location.reload();
      return;
    }
    setStatus("ended");
    console.warn("The session ended; sending the user to sign in again.", error);
    // A full page load, so AuthKit and Convex start over from the new session.
    window.location.assign(signInAgainPath(window.location));
  }, []);

  // Several subscriptions can fail at once, but only one diagnosis is wanted:
  // each asks the server to refresh, and the first answer settles all of them.
  const diagnosing = useRef<Promise<void> | null>(null);
  const onRefreshFailed = useCallback(
    (error: unknown, failedAttempt: number) => {
      if (redirecting.current || diagnosing.current) return;
      diagnosing.current = recover(error, failedAttempt).finally(() => {
        diagnosing.current = null;
      });
    },
    [recover],
  );

  const recovery = useMemo(
    () => ({ attempt, onToken, onRefreshFailed }),
    [attempt, onToken, onRefreshFailed],
  );

  return (
    <SessionStatusContext.Provider value={status}>
      <RecoveryContext.Provider value={recovery}>
        <ConvexProviderWithAuth client={client} useAuth={useAuthFromWorkOS}>
          {children}
        </ConvexProviderWithAuth>
      </RecoveryContext.Provider>
    </SessionStatusContext.Provider>
  );
}
