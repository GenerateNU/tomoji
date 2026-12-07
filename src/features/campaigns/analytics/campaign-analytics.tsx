"use client";

import { useState } from "react";
import { CampaignWorkspace } from "../components/campaign-workspace";
import { AnalyticsView } from "./analytics-view";
import { emptyAnalytics, sampleAnalytics } from "./sample-data";

export function CampaignAnalytics({ campaignId }: { campaignId: string }) {
  const [preview, setPreview] = useState<"populated" | "empty">("populated");
  return (
    <CampaignWorkspace campaignId={campaignId} section="analytics">
      {() => (
        <AnalyticsView
          data={preview === "empty" ? emptyAnalytics : sampleAnalytics}
          preview={preview}
          onPreviewChange={setPreview}
        />
      )}
    </CampaignWorkspace>
  );
}
