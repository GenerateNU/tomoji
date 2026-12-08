import { createRoot } from "react-dom/client";
import { CompanyApplicationModal } from "@/features/applications/components/company-application-modal";
import { CompanyApplications } from "@/features/applications/components/company-applications";

const flags = new URLSearchParams(location.search);

createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-gray-25">
    {flags.get("screen") === "list" ? (
      <div className="p-10">
        <CompanyApplications />
      </div>
    ) : (
      <CompanyApplicationModal
        row={{
          applicationId: "application-1" as never,
          creatorId: "creator-1" as never,
          creatorName: "Jake Shane",
          campaignTitle: "Claude Opus 5.5",
          status: (flags.get("status") ?? "pending") as "pending",
          appliedAt: Date.UTC(2026, 11, 1, 12),
        }}
        onOpenChange={() => {}}
      />
    )}
  </main>,
);
