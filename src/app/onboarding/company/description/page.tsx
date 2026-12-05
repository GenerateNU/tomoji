import type { Metadata } from "next";
import { CompanyOnboardingFlow } from "@/features/onboarding/company/company-onboarding-flow";

export const metadata: Metadata = { title: "Describe your company · Tomoji" };

export default function CompanyDescriptionPage() {
  return <CompanyOnboardingFlow slug="description" />;
}
