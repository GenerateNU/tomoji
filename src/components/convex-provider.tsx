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
      {/* Keep recent assignment queries subscribed across short tab and dialog visits. */}
      <ConvexQueryCacheProvider expiration={60_000} maxIdleEntries={32}>
        {children}
      </ConvexQueryCacheProvider>
    </ConvexProviderWithAuth>
  );
}
