import { createRoot } from "react-dom/client";
import { AuthLayout } from "@/features/auth/components/auth-layout";
import { VerifyEmailForm } from "@/features/auth/components/verify-email-form";
import { fixture } from "./verification-services";

declare global {
  interface Window {
    verificationFixture: typeof fixture;
  }
}
window.verificationFixture = fixture;

// UI controls let computer-use checks hold the same boundaries as automated tests.
createRoot(document.getElementById("root")!).render(
  <>
    <aside className="border-b p-3 text-sm" aria-label="Fixture controls">
      <p>Isolated {fixture.role} email verification — simulated WorkOS and session refresh</p>
      <div className="flex flex-wrap gap-4">
        <button onClick={() => fixture.completeVerification("success")}>
          Accept code (fixture)
        </button>
        <button onClick={() => fixture.completeVerification("invalid")}>
          Reject code (fixture)
        </button>
        <button onClick={() => fixture.completeVerification("expired")}>
          Expire sign-in (fixture)
        </button>
        <button onClick={() => fixture.completeRefresh()}>Finish session refresh (fixture)</button>
      </div>
    </aside>
    <AuthLayout title="Verify your email">
      <VerifyEmailForm email={`${fixture.role}@example.test`} />
    </AuthLayout>
  </>,
);
