import { email, matches, minLength, required, type Rules } from "./form";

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

/** Checked before WorkOS, whose password policy still has the final say. */
export const MIN_PASSWORD = 8;

export type SignUpEmailField = "email";
export const signUpEmailRules: Rules<SignUpEmailField> = {
  email: [required("Email required"), email()],
};

/** The email rides along in a hidden field, so it's validated again. */
export type SignUpField =
  | "firstName"
  | "lastName"
  | "email"
  | "password"
  | "confirmPassword"
  | "accountType";
export const signUpRules: Rules<SignUpField> = {
  firstName: [required("First name required")],
  lastName: [required("Last name required")],
  email: [required("Email required"), email()],
  accountType: [required("Choose what you're signing up as")],
  password: [
    required("Password required"),
    minLength(MIN_PASSWORD, `Password must be at least ${MIN_PASSWORD} characters`),
  ],
  confirmPassword: [
    required("Confirm your password"),
    matches("password", "Passwords don't match"),
  ],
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
