import { createRoot } from "react-dom/client";
import { CompanyApplicationModal } from "@/features/applications/components/company-application-modal";
import { CompanyApplications } from "@/features/applications/components/company-applications";
import { Toaster } from "@/components/ui/sonner";

const flags = new URLSearchParams(location.search);

createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-gray-25">
    {flags.get("screen") === "list" ? (
      <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
        {/* The same wrapper as the /applications route, so previews match its spacing. */}
        <CompanyApplications />
      </div>
    ) : (
      <CompanyApplicationModal
        row={{
          applicationId: "application-1" as never,
          creatorId: "creator-1" as never,
          creatorName: "Jake Shane",
          opportunityTitle: "Launch day explainer",
          campaignTitle: "Claude Opus 5.5",
          status: (flags.get("status") ?? "pending") as "pending",
          appliedAt: Date.UTC(2026, 11, 1, 12),
        }}
        onOpenChange={() => {}}
      />
    )}
    <Toaster />
  </main>,
);
