import { createRoot } from "react-dom/client";
import { OnboardingFlow } from "@/features/onboarding/components/onboarding-flow";
import { ReadyStep } from "@/features/onboarding/components/ready-step";
import { CompanyOnboardingFlow } from "@/features/onboarding/company/company-onboarding-flow";
import { GettingReady } from "@/features/onboarding/company/getting-ready";
import type { OnboardingSlug } from "@/features/onboarding/lib/steps";
import { fixture } from "./onboarding-convex";
import { navigation } from "./onboarding-navigation";

declare global {
  interface Window {
    onboardingFixture: typeof fixture & { pushes: string[] };
  }
}
export {};

window.onboardingFixture = Object.assign(fixture, { pushes: navigation.pushes });

const slug = (new URLSearchParams(location.search).get("slug") ?? "connect-x") as
  | OnboardingSlug
  | "ready"
  | "getting-ready"
  | "company-description"
  | "company-profile-photo";

// Company steps need `&role=company`, which signs the fixture in as a company admin.
createRoot(document.getElementById("root")!).render(
  slug === "ready" ? (
    <ReadyStep />
  ) : slug === "getting-ready" ? (
    <GettingReady />
  ) : slug === "company-description" ? (
    <CompanyOnboardingFlow slug="description" />
  ) : slug === "company-profile-photo" ? (
    <CompanyOnboardingFlow slug="profile-photo" />
  ) : (
    <OnboardingFlow slug={slug} />
  ),
);
