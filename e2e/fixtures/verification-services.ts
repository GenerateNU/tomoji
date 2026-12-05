import type { FormState } from "@/features/auth/lib/form";
import type { VerifyEmailField } from "@/features/auth/lib/rules";
import { PREPARING_COMPANY } from "@/features/auth/lib/access";

const role = new URLSearchParams(location.search).get("role") === "company" ? "company" : "creator";
let verification: ((state: FormState<VerifyEmailField>) => void) | undefined;
let refresh: (() => void) | undefined;
let submittedCode = "";
const destinations: string[] = [];

/** Explicitly held service boundaries; production form state and React actions are unchanged. */
export const fixture = {
  role,
  destinations,
  get verifying() {
    return verification !== undefined;
  },
  get refreshing() {
    return refresh !== undefined;
  },
  get submittedCode() {
    return submittedCode;
  },
  completeVerification(outcome: "success" | "invalid" | "expired") {
    const settle = verification;
    verification = undefined;
    if (outcome === "success")
      settle?.({
        values: {},
        fieldErrors: {},
        formError: null,
        redirectTo: role === "company" ? PREPARING_COMPANY : "/onboarding/connect-x",
      });
    else if (outcome === "invalid")
      settle?.({
        values: { code: submittedCode },
        fieldErrors: { code: "That code didn't work. Check the email and try again." },
        formError: null,
      });
    else
      settle?.({
        values: {},
        fieldErrors: {},
        formError: "Your sign-in expired. Log in again to get a new code.",
      });
  },
  completeRefresh() {
    refresh?.();
    refresh = undefined;
  },
};

export async function verifyEmailAction(
  _previous: FormState<VerifyEmailField>,
  data: FormData,
): Promise<FormState<VerifyEmailField>> {
  submittedCode = String(data.get("code"));
  return new Promise((resolve) => {
    verification = resolve;
  });
}
const getAuth = () =>
  new Promise<void>((resolve) => {
    refresh = resolve;
  });
export function useAuth() {
  return { getAuth };
}
export function useRouter() {
  return {
    replace: (href: string) => {
      destinations.push(href);
    },
  };
}
