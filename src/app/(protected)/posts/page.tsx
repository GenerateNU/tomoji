import type { Metadata } from "next";
import { PostsView } from "@/features/posts/components/posts-view";

export const metadata: Metadata = { title: "Posts · Tomoji" };

/** `?post=<id>` opens that post's details, e.g. from a top-earning tile. */
export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ post?: string | string[] }>;
}) {
  const { post } = await searchParams;
  return (
    <div className="w-full px-4 py-12 sm:px-10 lg:px-16 lg:py-16">
      <PostsView linkedPostId={typeof post === "string" ? post : undefined} />
    </div>
  );
}
