import type { Metadata } from "next";
import { ApplicationsView } from "@/features/applications/components/applications-view";

export const metadata: Metadata = { title: "Applications · Tomoji" };

/**
 * `?application=<id>` opens that offer on its tab, and `?opportunity=<id>` the
 * opportunity a creator applied to, e.g. from a notification.
 */
export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ application?: string | string[]; opportunity?: string | string[] }>;
}) {
  const { application, opportunity } = await searchParams;
  return (
    <div className="w-full px-4 py-6 sm:px-8 lg:px-16 lg:pt-16 lg:pb-12">
      <ApplicationsView
        linkedApplicationId={typeof application === "string" ? application : undefined}
        linkedOpportunityId={typeof opportunity === "string" ? opportunity : undefined}
      />
    </div>
  );
}
