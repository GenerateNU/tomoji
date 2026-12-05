import type { Metadata } from "next";
import { PostsView } from "@/features/posts/components/posts-view";

export const metadata: Metadata = { title: "Posts · Tomoji" };

export default function PostsPage() {
  return (
    <div className="w-full px-4 py-12 sm:px-10 lg:px-16 lg:py-16">
      <PostsView />
    </div>
  );
}
