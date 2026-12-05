import { redirect } from "next/navigation";

/** Old link: creating a campaign is now a modal on the campaigns page. */
export default function NewCampaignPage() {
  redirect("/campaigns?create=campaign");
}
