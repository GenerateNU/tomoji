import { createRoot } from "react-dom/client";
import { CompanyApplicationModal } from "@/features/applications/components/company-application-modal";

createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-gray-25">
    <CompanyApplicationModal
      row={{
        applicationId: "application-1" as never,
        creatorId: "creator-1" as never,
        creatorName: "Jake Shane",
        campaignTitle: "Claude Opus 5.5",
        status: "pending",
        appliedAt: Date.UTC(2026, 11, 1),
      }}
      onOpenChange={() => {}}
    />
  </main>,
);
