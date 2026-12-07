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
import { SessionStatusContext, type SessionStatus } from "../hooks/use-session-status";
import { RECONNECT_DELAY_MS, recoveryStep, signInAgainPath } from "../lib/session-expiry";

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
 * fails. A refresh WorkOS refused sends the user to /login, set to bring them
 * back here; one that couldn't reach the server is retried when the browser
 * comes back online and every RECONNECT_DELAY_MS, without signing anyone out.
 * If refreshes keep failing while the browser is online, the page reloads
 * (see MAX_ONLINE_FAILURES).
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

  const onRefreshFailed = useCallback((error: unknown, failedAttempt: number) => {
    if (redirecting.current) return;
    const online = navigator.onLine;
    const failures = onlineFailures.current;
    if (!online) {
      failures.count = 0;
    } else if (failures.lastAttempt !== failedAttempt) {
      failures.lastAttempt = failedAttempt;
      failures.count += 1;
    }
    const step = recoveryStep(error, { online, failuresOnline: failures.count });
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
