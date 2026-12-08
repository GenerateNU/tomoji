import type { FunctionReturnType } from "convex/server";
import { RiFileTextLine, RiHeartLine, RiUser3Line } from "@remixicon/react";
import type { api } from "@convex/_generated/api";
import type { FollowerRange } from "@convex/models/followerRanges";
import { StatTile } from "@/components/stat-tile";
import { Skeleton } from "@/components/ui/skeleton";
import { formatFollowerRange } from "@/lib/follower-ranges";
import { iconProps } from "@/lib/icons";
import { cn } from "@/lib/utils";

type CreatorStats = FunctionReturnType<typeof api.creators.myStats>;

const count = new Intl.NumberFormat("en-US");
/** Shown where a figure exists but nothing has been recorded for it yet. */
const NOT_SET = "—";

function StatSkeleton() {
  // `Skeleton` is aria-hidden, so the waiting state needs its own text.
  return (
    <>
      <span className="sr-only">Loading statistic</span>
      <Skeleton className="h-7 w-16" />
    </>
  );
}

/**
 * What a creator claims (followers) next to what we measured (posts, likes).
 * Shared so a company sees the same figures the creator sees on their own
 * profile, formatted the same way.
 */
export function CreatorStatTiles({
  followerRange,
  stats,
  className,
}: {
  followerRange: FollowerRange | undefined;
  /** Undefined while the stats query is still in flight. */
  stats: CreatorStats | undefined;
  className?: string;
}) {
  return (
    <section aria-label="Statistics" className={cn("grid gap-3 sm:grid-cols-3", className)}>
      <StatTile
        label="Followers"
        value={followerRange === undefined ? NOT_SET : formatFollowerRange(followerRange)}
        icon={<RiUser3Line {...iconProps} />}
      />
      <StatTile
        label="Posts"
        value={stats === undefined ? <StatSkeleton /> : count.format(stats.posts)}
        icon={<RiFileTextLine {...iconProps} />}
      />
      <StatTile
        label="Avg. likes per post"
        value={
          stats === undefined ? (
            <StatSkeleton />
          ) : stats.averageLikes === null ? (
            NOT_SET
          ) : (
            count.format(stats.averageLikes)
          )
        }
        icon={<RiHeartLine {...iconProps} />}
      />
    </section>
  );
}
