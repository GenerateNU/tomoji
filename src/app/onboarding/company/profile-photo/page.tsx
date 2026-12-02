import type { Metadata } from "next";
import { CompanyOnboardingFlow } from "@/features/onboarding/company/company-onboarding-flow";

export const metadata: Metadata = { title: "Customize your profile · Tomoji" };

export default function CompanyProfilePhotoPage() {
  return <CompanyOnboardingFlow slug="profile-photo" />;
}
