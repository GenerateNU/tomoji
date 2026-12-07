import { createRoot } from "react-dom/client";
import { CreatorViewActivity } from "@/features/profile/components/creator-view-activity";

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto w-full max-w-3xl bg-gray-25 p-6">
    <CreatorViewActivity />
  </main>,
);
