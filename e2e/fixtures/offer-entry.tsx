import { createRoot } from "react-dom/client";
import { useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { AppShell } from "@/features/navigation/components/app-shell";
import { ApplicationModal } from "@/features/applications/components/application-modal";
import { Button } from "@/components/ui/button";

function Preview() {
  const [open, setOpen] = useState(true);
  return (
    <AppShell>
      <section className="p-8">
        <p>Offer fixture preview · synthetic data · no account actions</p>
        <Button onClick={() => setOpen(true)}>Open offer</Button>
        <ApplicationModal
          applicationId={"application0" as Id<"applications">}
          open={open}
          onOpenChange={setOpen}
        />
      </section>
    </AppShell>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
