import { redirect } from "next/navigation";

/** Old link: creating an opportunity is now a modal on the campaign page. */
export default async function NewOpportunityPage({
  params,
}: {
  params: Promise<{ campaignId: string }>;
}) {
  const { campaignId } = await params;
  redirect(`/campaigns/${campaignId}?create=opportunity`);
}
