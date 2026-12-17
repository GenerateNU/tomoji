import { createRoot } from "react-dom/client";
import { CompanyApplications } from "@/features/applications/components/company-applications";

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto w-full max-w-6xl px-4 py-6">
    <CompanyApplications />
  </main>,
);
