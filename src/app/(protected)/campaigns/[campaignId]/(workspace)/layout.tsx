import type { ReactNode } from "react";
import { CampaignWorkspace } from "@/features/company-opportunities/components/campaign-dashboard";

/** The campaign's side nav, shared by its opportunities and creators pages. */
export default async function CampaignWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  return <CampaignWorkspace campaignId={campaignId}>{children}</CampaignWorkspace>;
}
