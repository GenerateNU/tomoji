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
import { RECONNECT_DELAY_MS, classifyRefreshFailure, signInAgainPath } from "../lib/session-expiry";

type Recovery = {
  /** Bumped to make Convex fetch a token again after an unreachable refresh. */
  attempt: number;
  onToken: () => void;
  onRefreshFailed: (error: unknown) => void;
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
        onRefreshFailed(error);
        return null;
      }
    },
    // `attempt` is read only to give each retry a new function identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    if (!redirecting.current) setStatus("active");
  }, []);

  const onRefreshFailed = useCallback((error: unknown) => {
    if (redirecting.current) return;
    if (classifyRefreshFailure(error) === "unreachable") {
      setStatus("reconnecting");
      return;
    }
    redirecting.current = true;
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
