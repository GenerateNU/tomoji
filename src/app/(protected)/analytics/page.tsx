import type { Metadata } from "next";
import { CompanyAnalytics } from "@/features/company-analytics/company-analytics";

export const metadata: Metadata = { title: "Analytics · Tomoji" };

export default function AnalyticsPage() {
  return <CompanyAnalytics />;
}
