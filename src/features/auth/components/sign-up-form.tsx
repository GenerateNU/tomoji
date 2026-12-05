"use client";

import { signUpAction } from "@/app/auth/actions";
import { useAuthForm } from "../hooks/use-auth-form";
import { emptyFormState } from "../lib/form";
import { PREPARING_COMPANY, withNext } from "../lib/access";
import { signUpRules, type AccountType, type SignUpField } from "../lib/rules";
import { OrDivider } from "./or-divider";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
import { GoogleButton } from "./google-button";
import { SubmitButton } from "./submit-button";
import { TextLink } from "./text-link";

const initialState = emptyFormState<SignUpField>();

/**
 * Everything but the company name, which a company has already given on the
 * screen before this one and which is held in a cookie from there. That is why
 * Google needs nothing special here: whatever it returns, the name is waiting.
 */
export function SignUpForm({
  next = "/",
  accountType,
}: {
  next?: string;
  accountType: AccountType;
}) {
  const { state, field, formProps, busy } = useAuthForm(signUpAction, initialState, signUpRules);
  const after = accountType === "company" ? PREPARING_COMPANY : next;

  return (
    <>
      <GoogleButton next={after} />
      <OrDivider />
      <form {...formProps} className="grid gap-4">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="accountType" value={accountType} />
        <FormAlert message={state.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            required
            label="First name"
            autoComplete="given-name"
            {...field("firstName")}
          />
          <FormField required label="Last name" autoComplete="family-name" {...field("lastName")} />
        </div>
        <FormField required label="Email" type="email" autoComplete="email" {...field("email")} />
        <FormField
          required
          label="Password"
          type="password"
          autoComplete="new-password"
          {...field("password")}
        />
        <SubmitButton busy={busy}>Get started</SubmitButton>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account? <TextLink href={withNext("/login", next)}>Log in</TextLink>
      </p>
    </>
  );
}
