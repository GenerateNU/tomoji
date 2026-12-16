"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { RiTwitterXFill } from "@remixicon/react";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { RequireAccount } from "@/features/users/components/require-account";
import { useLinkedItem } from "@/hooks/use-linked-item";
import { useNow } from "@/hooks/use-now";
import { formatRelativeTime } from "@/lib/relative-time";
import { AllPosts } from "./all-posts";
import { PostAnalytics } from "./post-analytics";
import { PostDetailModal } from "./post-detail-modal";
import { RecentPosts } from "./recent-posts";

/** The creator's published posts: the latest ones, totals across them, and a sortable list. */
export function PostsView({ linkedPostId }: { linkedPostId?: string }) {
  return (
    <RequireAccount
      role="creator"
      next="/posts"
      wrongRole="This page shows a creator's own posts."
      loading="Loading your posts…"
    >
      <CreatorPosts linkedPostId={linkedPostId} />
    </RequireAccount>
  );
}

function CreatorPosts({ linkedPostId }: { linkedPostId?: string }) {
  const list = useQuery(api.posts.listMine);
  const [openPostId, setOpenPostId] = useState<string | null>(null);
  const posts = list?.posts;
  // The modal loads by ID, so a linked post opens even when it isn't in the
  // list; a bad or replaced ID shows the modal's unavailable state.
  const changeModalOpen = useLinkedItem("post", linkedPostId, {
    onOpen: setOpenPostId,
    onOpenChange: (open) => {
      if (!open) setOpenPostId(null);
    },
  });

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-heading-lg text-gray-950">Posts</h1>
        {list === undefined ? (
          <Skeleton className="h-5 w-48" />
        ) : (
          list.metricsUpdatedAt !== null && <UpdatedAt at={list.metricsUpdatedAt} />
        )}
      </header>

      <div className="flex flex-col gap-8">
        <RecentPosts posts={posts} onOpen={setOpenPostId} />
        <PostAnalytics />
        <AllPosts posts={posts} onOpen={setOpenPostId} />
        {list?.isPartial && (
          <p className="text-body-xs text-gray-500">
            Showing posts from your 50 most recent assignments in each status.
          </p>
        )}
      </div>

      <PostDetailModal postId={openPostId} onClose={() => changeModalOpen(false)} />
    </div>
  );
}

/** When X counts were last read, e.g. "Updated 2 hours ago from X". */
function UpdatedAt({ at }: { at: number }) {
  const now = useNow();
  return (
    <p className="text-body text-gray-500">
      Updated <time dateTime={new Date(at).toISOString()}>{formatRelativeTime(at, now)}</time> from{" "}
      <RiTwitterXFill aria-label="X" className="inline size-4 align-[-2px] text-gray-950" />
    </p>
  );
}
