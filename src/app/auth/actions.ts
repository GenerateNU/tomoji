"use server";

import { api } from "@convex/_generated/api";
import { getWorkOS, saveSession, signOut } from "@workos-inc/authkit-nextjs";
import { NotFoundException, type AuthenticationResponse } from "@workos-inc/node";
import { ConvexHttpClient } from "convex/browser";
import { redirect } from "next/navigation";
import { PREPARING_COMPANY, safeNext } from "@/features/auth/lib/access";
import {
  classifyAuthError,
  EMAIL_TAKEN,
  type AuthFailure,
  type AuthFlow,
} from "@/features/auth/lib/auth-errors";
import { echoable, parseForm, type FormState } from "@/features/auth/lib/form";
import {
  clearPendingCompany,
  readPendingCompany,
  savePendingCompany,
} from "@/features/auth/lib/pending-company";
import {
  clearPendingAuth,
  readPendingAuth,
  savePendingAuth,
} from "@/features/auth/lib/pending-auth";
import {
  COMPANY_NAME_TAKEN,
  companyNameRules,
  forgotPasswordRules,
  logInRules,
  resetPasswordRules,
  isAccountType,
  MAX_COMPANY_NAME,
  signUpEmailRules,
  signUpRules,
  verifyEmailRules,
  type CompanyNameField,
  type ForgotPasswordField,
  type LogInField,
  type ResetPasswordField,
  type SignUpEmailField,
  type SignUpField,
  type VerifyEmailField,
} from "@/features/auth/lib/rules";

// Where everyone lands after signing in. Pages pick the creator or company
// view from the user's role.
const HOME = "/";

const userManagement = () => getWorkOS().userManagement;
const convex = () => new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
const clientId = () => process.env.WORKOS_CLIENT_ID!;
// saveSession only uses this URL to decide cookie settings (domain, secure).
const sessionUrl = () => process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI!;

export async function signOutAction() {
  const returnTo = new URL(process.env.NEXT_PUBLIC_WORKOS_REDIRECT_URI!).origin;
  await signOut({ returnTo });
}

/** Drops the held company name once the company it describes exists. */
export async function companyCreatedAction(): Promise<void> {
  await clearPendingCompany();
}

/** The company signup screen that collects everything else. */
function detailsPath(next: string): string {
  const params = new URLSearchParams({ role: "company", step: "details" });
  if (next !== "/") params.set("next", next);
  return `/signup?${params.toString()}`;
}

/**
 * Takes the company's name and holds it, so every later step can assume it is
 * there. Google says nothing about which company an account is for, and email
 * verification can happen in between, so the name cannot live in the details
 * form alongside the fields it has to outlive.
 */
export async function companyNameAction(
  _previous: FormState<CompanyNameField>,
  formData: FormData,
): Promise<FormState<CompanyNameField>> {
  const parsed = parseForm(formData, companyNameRules);
  if (!parsed.ok) return parsed.state;
  const { companyName } = parsed.data;

  const problem =
    companyName.length > MAX_COMPANY_NAME
      ? `Keep this under ${MAX_COMPANY_NAME} characters`
      : (await companyNameTaken(companyName))
        ? COMPANY_NAME_TAKEN
        : null;
  if (problem !== null) {
    return {
      values: echoable(parsed.data),
      fieldErrors: { companyName: problem },
      formError: null,
    };
  }

  await savePendingCompany(companyName);
  redirect(detailsPath(safeNext(formData.get("next"))));
}

export type SignUpEmailState = FormState<SignUpEmailField> & {
  /** The email, once it's free to use. */
  available: string | null;
};

/**
 * Signup's email step: flags a taken email early. Best effort; `signUpAction`
 * still refuses a taken email.
 */
export async function signUpEmailAction(
  _previous: SignUpEmailState,
  formData: FormData,
): Promise<SignUpEmailState> {
  const parsed = parseForm(formData, signUpEmailRules);
  if (!parsed.ok) return { ...parsed.state, available: null };
  const { email } = parsed.data;

  if (await emailTaken(email)) {
    return {
      values: { email },
      fieldErrors: { email: EMAIL_TAKEN.message },
      formError: null,
      available: null,
    };
  }
  return {
    values: { email },
    fieldErrors: {},
    formError: null,
    available: email,
  };
}

export async function signUpAction(
  _previous: FormState<SignUpField>,
  formData: FormData,
): Promise<FormState<SignUpField>> {
  const parsed = parseForm(formData, signUpRules);
  if (!parsed.ok) return parsed.state;
  const { firstName, lastName, email, password } = parsed.data;
  const accountType = isAccountType(parsed.data.accountType) ? parsed.data.accountType : "creator";
  // The name was taken and held a screen ago. Gone means the hold expired;
  // claimed since means someone else got there first. Either way this belongs
  // back on the naming screen, before an account exists to strand.
  if (accountType === "company") {
    const held = await readPendingCompany();
    if (held === null || (await companyNameTaken(held))) {
      await clearPendingCompany();
      redirect("/signup?role=company&error=company_name");
    }
  }

  // Every self-serve account starts as a creator; the user.created webhook
  // syncs it into Convex. A retry after a half-finished attempt hits
  // email_not_available, which tells the user to log in instead.
  try {
    await userManagement().createUser({ email, password, firstName, lastName });
  } catch (error) {
    const failure = classifyAuthError(error, "sign_up");
    // WorkOS rejects a weak password before checking the email, so someone who
    // already has an account would be told to fix a password they don't need.
    if (failure.kind === "field" && failure.field === "password" && (await emailTaken(email))) {
      return toState(EMAIL_TAKEN, error, "sign_up", parsed.data);
    }
    return failureState("sign_up", error, parsed.data);
  }

  const next = accountType === "company" ? PREPARING_COMPANY : safeNext(formData.get("next"));

  return signIn("sign_up", parsed.data, email, next, () =>
    userManagement().authenticateWithPassword({
      clientId: clientId(),
      email,
      password,
    }),
  );
}

/**
 * Asked before the WorkOS user is created, so a name that is already claimed
 * costs the user a form error rather than a half-made account they cannot
 * finish. The form checks as they type; this is what a race or a stale answer
 * falls through to. A failed lookup lets the signup proceed — `createCompany`
 * still refuses, one step later.
 */
async function companyNameTaken(name: string): Promise<boolean> {
  try {
    return !(await convex().query(api.companies.nameAvailable, { name }));
  } catch {
    return false;
  }
}

/** Best effort: on a failed lookup, the caller falls back to its own message. */
async function emailTaken(email: string): Promise<boolean> {
  try {
    const { data } = await userManagement().listUsers({ email });
    return data.length > 0;
  } catch {
    return false;
  }
}

export async function logInAction(
  _previous: FormState<LogInField>,
  formData: FormData,
): Promise<FormState<LogInField>> {
  const parsed = parseForm(formData, logInRules);
  if (!parsed.ok) return parsed.state;
  const { email, password } = parsed.data;

  return signIn("log_in", parsed.data, email, safeNext(formData.get("next")), () =>
    userManagement().authenticateWithPassword({
      clientId: clientId(),
      email,
      password,
    }),
  );
}

export async function verifyEmailAction(
  _previous: FormState<VerifyEmailField>,
  formData: FormData,
): Promise<FormState<VerifyEmailField>> {
  const parsed = parseForm(formData, verifyEmailRules);
  if (!parsed.ok) return parsed.state;

  const pending = await readPendingAuth();
  if (pending === null) {
    return {
      values: {},
      fieldErrors: {},
      formError: "Your sign-in expired. Log in again to get a new code.",
    };
  }

  return signIn("verify_email", parsed.data, pending.email, pending.next, async () => {
    const response = await userManagement().authenticateWithEmailVerification({
      clientId: clientId(),
      code: parsed.data.code,
      pendingAuthenticationToken: pending.token,
    });
    await clearPendingAuth();
    return response;
  });
}

export type ForgotPasswordState = FormState<ForgotPasswordField> & {
  sentTo: string | null;
};

export async function requestPasswordResetAction(
  _previous: ForgotPasswordState,
  formData: FormData,
): Promise<ForgotPasswordState> {
  const parsed = parseForm(formData, forgotPasswordRules);
  if (!parsed.ok) return { ...parsed.state, sentTo: null };
  const { email } = parsed.data;

  try {
    // WorkOS emails the link, pointing at the password reset URL set in its dashboard.
    await userManagement().createPasswordReset({ email });
  } catch (error) {
    // Unknown emails get the same confirmation, so this form can't be used to
    // find out who has an account.
    if (!(error instanceof NotFoundException)) {
      return {
        ...failureState("request_reset", error, parsed.data),
        sentTo: null,
      };
    }
  }
  return { values: { email }, fieldErrors: {}, formError: null, sentTo: email };
}

export async function resetPasswordAction(
  _previous: FormState<ResetPasswordField>,
  formData: FormData,
): Promise<FormState<ResetPasswordField>> {
  const parsed = parseForm(formData, resetPasswordRules);
  if (!parsed.ok) return parsed.state;
  const { token, password } = parsed.data;

  let email: string;
  try {
    ({
      user: { email },
    } = await userManagement().resetPassword({ token, newPassword: password }));
  } catch (error) {
    return failureState("reset_password", error, parsed.data);
  }

  // The link comes from an email, so there's no page to return to.
  return signIn("log_in", parsed.data, email, HOME, () =>
    userManagement().authenticateWithPassword({
      clientId: clientId(),
      email,
      password,
    }),
  );
}

/**
 * Runs a WorkOS authentication and saves the session. Failures come back as
 * form state, except a required email code, which moves the user to
 * /verify-email.
 *
 * `next` is where the user was headed; it rides along through the verify-email step.
 *
 * Success returns `redirectTo` rather than redirecting here: the client's
 * AuthKitProvider (and Convex with it) only learns about the new session when
 * the form asks it to, before navigating.
 */
async function signIn<Field extends string>(
  flow: AuthFlow,
  data: Record<Field, string>,
  email: string,
  next: string,
  authenticate: () => Promise<AuthenticationResponse>,
): Promise<FormState<Field>> {
  let response: AuthenticationResponse;
  try {
    response = await authenticate();
  } catch (error) {
    const failure = classifyAuthError(error, flow);
    if (failure.kind !== "verify_email") return toState(failure, error, flow, data);
    await savePendingAuth({
      token: failure.pendingAuthenticationToken,
      email,
      next,
    });
    redirect("/verify-email");
  }
  await saveSession(response, sessionUrl());
  return { values: {}, fieldErrors: {}, formError: null, redirectTo: next };
}

function failureState<Field extends string>(
  flow: AuthFlow,
  error: unknown,
  data: Record<Field, string>,
): FormState<Field> {
  const failure = classifyAuthError(error, flow);
  // Only sign-ins can pause for an emailed code; these flows don't sign in yet.
  if (failure.kind === "verify_email") {
    return toState(
      { kind: "form", message: "Log in to finish verifying your email." },
      error,
      flow,
      data,
    );
  }
  return toState(failure, error, flow, data);
}

function toState<Field extends string>(
  failure: Exclude<AuthFailure, { kind: "verify_email" }>,
  error: unknown,
  flow: AuthFlow,
  data: Record<Field, string>,
): FormState<Field> {
  if (failure.kind === "form" && failure.unexpected) logUnexpected(flow, error);
  const values = echoable(data);
  if (failure.kind === "form") return { values, fieldErrors: {}, formError: failure.message };
  const fieldErrors: FormState<Field>["fieldErrors"] = {};
  fieldErrors[failure.field as Field] = failure.message;
  return { values, fieldErrors, formError: null };
}

/** Logs enough to find the request in WorkOS, and nothing the user typed. */
function logUnexpected(flow: AuthFlow, error: unknown) {
  const details =
    error instanceof Error
      ? {
          name: error.name,
          status: "status" in error ? error.status : undefined,
          requestID: "requestID" in error ? error.requestID : undefined,
        }
      : { name: typeof error };
  console.error(`[auth] ${flow} failed`, details);
}
