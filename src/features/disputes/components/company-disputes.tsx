"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { RiAddLine } from "@remixicon/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { iconProps } from "@/lib/icons";
import { CompanyCreateDisputeModal } from "./company-create-dispute-modal";
import { CompanyDisputesTable } from "./company-disputes-table";
import { DisputeDetailModal } from "./dispute-detail-modal";

/**
 * The company's disputes: Active and Past tabs with counts, a sortable table,
 * and Create dispute. Only admins can open one, so members see it disabled.
 */
export function CompanyDisputes({ isAdmin }: { isAdmin: boolean }) {
  const counts = useQuery(api.disputes.counts, {});
  const [creating, setCreating] = useState(false);
  const [viewing, setViewing] = useState<Id<"disputes"> | null>(null);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-heading-lg font-medium text-gray-950">Disputes</h1>
        <Button
          className="-my-1"
          disabled={!isAdmin}
          title={isAdmin ? undefined : "Only a company admin can create a dispute"}
          onClick={() => setCreating(true)}
        >
          <RiAddLine {...iconProps} />
          Create dispute
        </Button>
      </div>

      <Tabs defaultValue="open" className="gap-8">
        <TabsList>
          <TabsTrigger value="open">
            Active
            {counts && <TabsCount>{countLabel(counts.open)}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="resolved">
            Past
            {counts && <TabsCount>{countLabel(counts.resolved)}</TabsCount>}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="open">
          <CompanyDisputesTable status="open" onOpen={setViewing} />
        </TabsContent>
        <TabsContent value="resolved">
          <CompanyDisputesTable status="resolved" onOpen={setViewing} />
        </TabsContent>
      </Tabs>

      <CompanyCreateDisputeModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={({ disputeId, creatorName }) => {
          setCreating(false);
          toast.success(
            <>
              Dispute for <span className="font-medium">{creatorName}</span> was successfully
              submitted
            </>,
            { action: { label: "View", onClick: () => setViewing(disputeId) } },
          );
        }}
      />
      <DisputeDetailModal disputeId={viewing} viewer="company" onClose={() => setViewing(null)} />
    </div>
  );
}

/** "100+" once the count reaches its cap. */
function countLabel({ value, capped }: { value: number; capped: boolean }): string {
  return capped ? `${value}+` : String(value);
}
