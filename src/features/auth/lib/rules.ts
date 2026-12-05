import { email, required, type Rules } from "./form";

/**
 * Field rules for each auth form. The forms check them as the user types and
 * the server actions check them again, so both always agree.
 */
/** Matches the limit `companies.createOwn` enforces. */
export const MAX_COMPANY_NAME = 120;

/**
 * Shown when a company name is already claimed. Invitations are the only way
 * into a company that exists, so the message says so rather than just
 * refusing. Shared so the form and the server action word it the same.
 */
export const COMPANY_NAME_TAKEN =
  "That company already has an account. Ask an admin there to invite you.";

export const ACCOUNT_TYPES = ["creator", "company"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export function isAccountType(value: unknown): value is AccountType {
  return typeof value === "string" && (ACCOUNT_TYPES as readonly string[]).includes(value);
}

/** A company names itself on its own screen, before any of this. */
export type CompanyNameField = "companyName";
export const companyNameRules: Rules<CompanyNameField> = {
  companyName: [required("Company name required")],
};

export type SignUpField = "firstName" | "lastName" | "email" | "password" | "accountType";
export const signUpRules: Rules<SignUpField> = {
  firstName: [required("First name required")],
  lastName: [required("Last name required")],
  email: [required("Email required"), email()],
  accountType: [required("Choose what you're signing up as")],
  // No strength rules here: WorkOS's password policy decides, and its
  // rejection shows on the field as "Choose a stronger password."
  password: [required("Password required")],
};

export type LogInField = "email" | "password";
export const logInRules: Rules<LogInField> = {
  email: [required("Email required"), email()],
  password: [required("Password required")],
};

export type ForgotPasswordField = "email";
export const forgotPasswordRules: Rules<ForgotPasswordField> = {
  email: [required("Email required"), email()],
};

export type ResetPasswordField = "token" | "password";
export const resetPasswordRules: Rules<ResetPasswordField> = {
  token: [required("This reset link is incomplete. Request a new one.")],
  password: [required("Password required")],
};

export type VerifyEmailField = "code";
export const verifyEmailRules: Rules<VerifyEmailField> = {
  code: [required("Enter the code from your email")],
};
