import { createRoot } from "react-dom/client";
import { PostsView } from "@/features/posts/components/posts-view";
import { AppShell } from "@/features/navigation/components/app-shell";
import { fixture } from "./posts-convex";

declare global {
  interface Window {
    postsFixture: typeof fixture;
  }
}

window.postsFixture = fixture;

createRoot(document.getElementById("root")!).render(
  <AppShell>
    <div className="w-full px-4 py-12 sm:px-10 lg:px-16 lg:py-16">
      {/* The page passes `?post=<id>` in; here the fixture reads it itself. */}
      <PostsView linkedPostId={new URLSearchParams(location.search).get("post") ?? undefined} />
    </div>
  </AppShell>,
);
