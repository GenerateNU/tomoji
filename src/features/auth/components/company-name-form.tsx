"use client";

import { useState } from "react";
import { companyNameAction } from "@/app/auth/actions";
import { useAuthForm } from "../hooks/use-auth-form";
import { useCompanyName } from "../hooks/use-company-name";
import { emptyFormState, type FormState } from "../lib/form";
import { withNext } from "../lib/access";
import {
  COMPANY_NAME_TAKEN,
  companyNameRules,
  MAX_COMPANY_NAME,
  type CompanyNameField,
} from "../lib/rules";
import { FormAlert } from "./form-alert";
import { FormField } from "./form-field";
import { SubmitButton } from "./submit-button";
import { TextLink } from "./text-link";

/**
 * The first thing a company signup asks. Held on its own screen because every
 * later step depends on it: Google comes back saying nothing about which
 * company an account belongs to, so the name has to already be stored.
 */
export function CompanyNameForm({
  next = "/",
  notice = null,
}: {
  next?: string;
  /** A problem from before this screen, e.g. a hold that expired. */
  notice?: string | null;
}) {
  const initialState: FormState<CompanyNameField> = {
    ...emptyFormState<CompanyNameField>(),
    formError: notice,
  };
  const { state, field, formProps, busy } = useAuthForm(
    companyNameAction,
    initialState,
    companyNameRules,
  );
  const companyField = field("companyName");
  // The field is uncontrolled, so the live check needs its own copy.
  const [companyName, setCompanyName] = useState(state.values.companyName ?? "");
  const taken = useCompanyName(companyName) === "taken";

  return (
    <>
      <form {...formProps} className="grid gap-4">
        <input type="hidden" name="next" value={next} />
        <FormAlert message={state.formError} />
        <FormField
          required
          autoFocus
          label="Company name"
          autoComplete="organization"
          maxLength={MAX_COMPANY_NAME}
          hint="You'll be its first admin and can invite teammates later."
          {...companyField}
          error={companyField.error ?? (taken ? COMPANY_NAME_TAKEN : undefined)}
          onChange={(event) => {
            companyField.onChange(event);
            setCompanyName(event.currentTarget.value);
          }}
        />
        <SubmitButton busy={busy} blocked={taken}>
          Continue
        </SubmitButton>
      </form>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account? <TextLink href={withNext("/login", next)}>Log in</TextLink>
      </p>
    </>
  );
}
