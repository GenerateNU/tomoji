import { AppShell } from "@/features/navigation/components/app-shell";
import { OnboardingGate } from "@/features/onboarding/components/onboarding-gate";

/**
 * Wraps every signed-in page in the sidebar shell, which renders the page's
 * `<main>`. The onboarding gate sits inside it so the sidebar's loading state
 * shows while the gate decides, instead of the whole screen waiting.
 */
export default function ProtectedLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell>
      <OnboardingGate>{children}</OnboardingGate>
    </AppShell>
  );
}
