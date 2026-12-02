"use client";

import { useState, type SubmitEvent } from "react";
import { signUpAction } from "@/app/auth/actions";
import { useAuthForm } from "../hooks/use-auth-form";
import { useCompanyName } from "../hooks/use-company-name";
import { emptyFormState } from "../lib/form";
import { withNext } from "../lib/access";
import {
  COMPANY_NAME_TAKEN,
  MAX_COMPANY_NAME,
  signUpRules,
  type AccountType,
  type SignUpField,
} from "../lib/rules";
// import { OrDivider } from "./or-divider";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
// import { GoogleButton } from "./google-button";
import { SubmitButton } from "./submit-button";
import { TextLink } from "./text-link";

const initialState = emptyFormState<SignUpField>();

/** `next` is where to go after signing up. A company also names itself here. */
export function SignUpForm({
  next = "/",
  accountType,
}: {
  next?: string;
  accountType: AccountType;
}) {
  const { state, field, formProps, busy } = useAuthForm(signUpAction, initialState, signUpRules);
  const isCompany = accountType === "company";
  const companyField = field("companyName");

  const [companyName, setCompanyName] = useState(state.values.companyName ?? "");
  const nameStatus = useCompanyName(isCompany ? companyName : "");
  const taken = nameStatus === "taken";
  // A name still being checked is let through; the action asks again.
  const companyNameError = companyField.error ?? (taken ? COMPANY_NAME_TAKEN : undefined);

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    if (taken) {
      event.preventDefault();
      const input = event.currentTarget.elements.namedItem("companyName");
      if (input instanceof HTMLElement) input.focus();
      return;
    }
    formProps.onSubmit(event);
  }

  return (
    <>
      {/*<GoogleButton next={next} />*/}
      {/*<OrDivider />*/}
      <form {...formProps} onSubmit={onSubmit} className="grid gap-4">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="accountType" value={accountType} />
        <FormAlert message={state.formError} />
        {isCompany && (
          <FormField
            required
            label="Company name"
            autoComplete="organization"
            maxLength={MAX_COMPANY_NAME}
            hint="You'll be its first admin and can invite teammates later."
            {...companyField}
            error={companyNameError}
            onChange={(event) => {
              companyField.onChange(event);
              setCompanyName(event.currentTarget.value);
            }}
          />
        )}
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
        <SubmitButton busy={busy} blocked={taken}>
          Get started
        </SubmitButton>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account? <TextLink href={withNext("/login", next)}>Log in</TextLink>
      </p>
    </>
  );
}
