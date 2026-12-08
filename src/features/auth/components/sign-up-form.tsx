"use client";

import { useEffect, useState } from "react";
import { signUpAction, signUpEmailAction, type SignUpEmailState } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { useAuthForm } from "../hooks/use-auth-form";
import { emptyFormState } from "../lib/form";
import { PREPARING_COMPANY, withNext } from "../lib/access";
import { GOOGLE_SIGN_IN_ENABLED } from "../lib/google-sign-in";
import { signUpEmailRules, signUpRules, type AccountType, type SignUpField } from "../lib/rules";
import { AuthHeading } from "./auth-layout";
import { OrDivider } from "./or-divider";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
import { GoogleButton } from "./google-button";
import { SubmitButton } from "./submit-button";
import { TextLink } from "./text-link";

const DESCRIPTIONS: Record<AccountType, string> = {
  creator: "Create your account to start connecting with tech companies today.",
  company: "Create your account to start connecting with tech UGC creators.",
};

/**
 * Two steps for creators and companies alike: email (or Google), then details.
 * The email stays in state, not the URL. A company's name is already held in a
 * cookie from the previous screen.
 */
export function SignUpForm({
  next = "/",
  accountType,
}: {
  next?: string;
  accountType: AccountType;
}) {
  // Set once the email step succeeds.
  const [email, setEmail] = useState<string | null>(null);
  // Prefills the email step on Back.
  const [emailStart, setEmailStart] = useState({
    email: "",
    error: undefined as string | undefined,
  });

  if (email === null) {
    return (
      <EmailStep
        next={next}
        accountType={accountType}
        initialEmail={emailStart.email}
        initialError={emailStart.error}
        onContinue={setEmail}
      />
    );
  }

  return (
    <DetailsStep
      next={next}
      accountType={accountType}
      email={email}
      onBack={(error) => {
        setEmailStart({ email, error });
        setEmail(null);
      }}
    />
  );
}

function EmailStep({
  next,
  accountType,
  initialEmail,
  initialError,
  onContinue,
}: {
  next: string;
  accountType: AccountType;
  initialEmail: string;
  initialError?: string;
  onContinue: (email: string) => void;
}) {
  const initialState: SignUpEmailState = {
    values: { email: initialEmail },
    fieldErrors: initialError ? { email: initialError } : {},
    formError: null,
    available: null,
  };
  const { state, errors, field, formProps, busy } = useAuthForm(
    signUpEmailAction,
    initialState,
    signUpEmailRules,
  );

  const available = state.available;
  useEffect(() => {
    if (available !== null) onContinue(available);
  }, [available, onContinue]);

  return (
    <>
      <AuthHeading title="Welcome to Ohani" description={DESCRIPTIONS[accountType]} />
      {GOOGLE_SIGN_IN_ENABLED && (
        <>
          <GoogleButton next={accountType === "company" ? PREPARING_COMPANY : next} />
          <OrDivider />
        </>
      )}
      <form {...formProps} className="grid gap-4">
        <FormAlert message={state.formError} />
        <FormField
          required
          autoFocus={Boolean(initialEmail)}
          label="Email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          {...field("email")}
        />
        <SubmitButton busy={busy || available !== null} blocked={Boolean(errors.email)}>
          Continue
        </SubmitButton>
      </form>
      <SignUpFooter next={next} />
    </>
  );
}

const initialDetailsState = emptyFormState<SignUpField>();

function DetailsStep({
  next,
  accountType,
  email,
  onBack,
}: {
  next: string;
  accountType: AccountType;
  email: string;
  /** Returns to the email step, optionally with an error for it. */
  onBack: (error?: string) => void;
}) {
  const { state, field, recheck, formProps, busy } = useAuthForm(
    signUpAction,
    initialDetailsState,
    signUpRules,
  );

  // The email can still be taken by now; it's fixed on its own step.
  const emailError = state.fieldErrors.email;
  useEffect(() => {
    if (emailError) onBack(emailError);
  }, [emailError, onBack]);

  const password = field("password");

  return (
    <>
      <AuthHeading
        title="Create your account"
        description={
          <>
            Signing up as <span className="break-all text-foreground">{email}</span>
          </>
        }
      />
      <form {...formProps} className="grid gap-4">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="accountType" value={accountType} />
        <input type="hidden" name="email" value={email} />
        <FormAlert message={state.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            required
            markRequired
            autoFocus
            label="First name"
            autoComplete="given-name"
            placeholder="Enter first name"
            {...field("firstName")}
          />
          <FormField
            required
            markRequired
            label="Last name"
            autoComplete="family-name"
            placeholder="Enter last name"
            {...field("lastName")}
          />
        </div>
        <FormField
          required
          markRequired
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="Enter password"
          {...password}
          onChange={(event) => {
            password.onChange(event);
            recheck("confirmPassword", event.currentTarget.form);
          }}
        />
        <FormField
          required
          markRequired
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          placeholder="Re-enter password"
          {...field("confirmPassword")}
        />
        <div className="grid grid-cols-2 gap-4">
          <Button
            type="button"
            variant="secondary-subtle"
            fullWidth
            disabled={busy}
            onClick={() => onBack()}
          >
            Back
          </Button>
          <SubmitButton busy={busy}>Get started</SubmitButton>
        </div>
      </form>
    </>
  );
}

function SignUpFooter({ next }: { next: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      Already have an account? <TextLink href={withNext("/login", next)}>Log in here</TextLink>
    </p>
  );
}
