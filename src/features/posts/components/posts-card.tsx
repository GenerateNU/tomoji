"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { useState } from "react";
import { Panel } from "@/components/panel";
import { StatTile } from "@/components/stat-tile";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { formatChange, percentChange } from "@/features/earnings/lib/earnings-range";

const DAY_MS = 86_400_000;
// The card has no range picker: it compares the last 30 days with the 30 before.
const WINDOW_DAYS = 30;

function trend(current: number | null | undefined, previous: number | null | undefined) {
  if (current == null || previous == null) return undefined;
  const change = percentChange(current, previous);
  return change === null ? undefined : formatChange(change);
}

function formatCount(value: number | null | undefined) {
  return value == null ? "—" : value.toLocaleString("en-US");
}

/**
 * Home's posts: average views and likes per post that went live in the last
 * 30 days (`posts.summary`), and what the best post earned in that time
 * (`payouts.summary`'s top post), each against the 30 days before.
 */
export function PostsCard() {
  // Local midnight, fixed when Home opens so the query arguments stay the same.
  const [range] = useState(() => {
    const today = new Date();
    const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    return {
      from: midnight - WINDOW_DAYS * DAY_MS,
      previousFrom: midnight - 2 * WINDOW_DAYS * DAY_MS,
    };
  });
  const posts = useQuery(api.posts.summary, range);
  const earnings = useQuery(api.payouts.summary, range);
  const top = earnings?.topPosts[0];

  return (
    <Panel title="Posts" description={`Average performance per post, last ${WINDOW_DAYS} days`}>
      {posts === undefined || earnings === undefined ? (
        <div aria-busy className="grid gap-4 sm:grid-cols-3">
          <span role="status" className="sr-only">
            Loading post performance…
          </span>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-[5.75rem] rounded" />
          ))}
        </div>
      ) : posts.current.posts === 0 && top === undefined ? (
        <p className="py-2 text-body-sm text-gray-500">
          No posts went live in the last {WINDOW_DAYS} days. Once one does, its views and likes show
          here.
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <StatTile
            label="Avg. views"
            value={formatCount(posts.current.averageViews)}
            trend={trend(posts.current.averageViews, posts.previous?.averageViews)}
          />
          <StatTile
            label="Avg. likes"
            value={formatCount(posts.current.averageLikes)}
            trend={trend(posts.current.averageLikes, posts.previous?.averageLikes)}
          />
          <StatTile
            label="Highest performing"
            value={top ? formatMoney(top.amount) : "—"}
            trend={trend(top?.amount, top?.previousAmount)}
          />
        </div>
      )}
      <p className="text-right text-body-xs text-gray-500">Data pulled from X. Updates daily.</p>
    </Panel>
  );
}
