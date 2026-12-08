"use client";

import { useAccessToken, useAuth } from "@workos-inc/authkit-nextjs/components";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache/provider";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { useCallback, useMemo, useRef } from "react";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

function useAuthFromWorkOS() {
  const { user, sessionId, loading: userLoading } = useAuth();
  const { getAccessToken, refresh } = useAccessToken();
  const userId = user?.id ?? null;
  const tokenSession = useRef(sessionId);

  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      try {
        const stale = forceRefreshToken || sessionId !== tokenSession.current;
        tokenSession.current = sessionId;
        const token = stale ? await refresh() : await getAccessToken();
        return token ?? null;
      } catch {
        return null;
      }
    },
    [getAccessToken, refresh, sessionId],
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

export function ConvexClientProvider({ children }: { children: React.ReactNode }) {
  return (
    <ConvexProviderWithAuth client={convex} useAuth={useAuthFromWorkOS}>
      {/*
        Queries stay subscribed for a while after their page unmounts, so going back
        to a page shows its data immediately and that data is never stale. The cost is
        server re-runs whenever the data changes, plus memory. The registry drops a
        newly released query at once when the idle cap is full (it isn't LRU), so the
        cap must comfortably exceed a heavy page's query count across the few pages a
        user moves between. Five minutes covers back-and-forth without keeping every
        page subscribed for the whole session.
      */}
      <ConvexQueryCacheProvider expiration={300_000} maxIdleEntries={200}>
        {children}
      </ConvexQueryCacheProvider>
    </ConvexProviderWithAuth>
  );
}
