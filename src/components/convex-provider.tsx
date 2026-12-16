"use client";

import { ConvexQueryCacheProvider } from "convex-helpers/react/cache/provider";
import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@/features/auth/components/convex-auth-provider";

const convex = new ConvexReactClient(process.env.NEXT_PUBLIC_CONVEX_URL!);

export function ConvexClientProvider({ children }: { children: React.ReactNode }) {
  return (
    <ConvexAuthProvider client={convex}>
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
    </ConvexAuthProvider>
  );
}
