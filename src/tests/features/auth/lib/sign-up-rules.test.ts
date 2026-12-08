import { describe, expect, test } from "vitest";
import { parseForm } from "@/features/auth/lib/form";
import {
  isAccountType,
  MAX_COMPANY_NAME,
  MIN_PASSWORD,
  signUpEmailRules,
  signUpRules,
} from "@/features/auth/lib/rules";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.append(key, value);
  return data;
}

const base = {
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  password: "correct horse battery staple",
  confirmPassword: "correct horse battery staple",
  accountType: "creator",
  companyName: "",
};

describe("signUpRules", () => {
  test("accepts a creator signup", () => {
    expect(parseForm(form(base), signUpRules).ok).toBe(true);
  });

  // A company names itself a screen earlier, and that name is held in a
  // cookie rather than resubmitted here.
  test("ignores a company name submitted alongside the details", () => {
    const parsed = parseForm(
      form({ ...base, accountType: "company", companyName: "Acme Robotics" }),
      signUpRules,
    );
    expect(parsed.ok && "companyName" in parsed.data).toBe(false);
  });

  test("requires an account type", () => {
    const parsed = parseForm(form({ ...base, accountType: "" }), signUpRules);
    expect(!parsed.ok && parsed.state.fieldErrors.accountType).toBeTruthy();
  });

  test("never echoes the password back", () => {
    const parsed = parseForm(form({ ...base, accountType: "" }), signUpRules);
    expect(!parsed.ok && parsed.state.values.password).toBeUndefined();
    expect(!parsed.ok && parsed.state.values.confirmPassword).toBeUndefined();
  });

  test(`rejects a password shorter than ${MIN_PASSWORD} characters`, () => {
    const parsed = parseForm(
      form({ ...base, password: "short", confirmPassword: "short" }),
      signUpRules,
    );
    expect(!parsed.ok && parsed.state.fieldErrors.password).toBe(
      "Password must be at least 8 characters",
    );
  });

  test("rejects a confirmation that doesn't match the password", () => {
    const parsed = parseForm(form({ ...base, confirmPassword: "something else" }), signUpRules);
    expect(!parsed.ok && parsed.state.fieldErrors.confirmPassword).toBe("Passwords don't match");
  });

  test("compares the confirmation without trimming", () => {
    const parsed = parseForm(form({ ...base, confirmPassword: `${base.password} ` }), signUpRules);
    expect(!parsed.ok && parsed.state.fieldErrors.confirmPassword).toBe("Passwords don't match");
  });
});

describe("signUpEmailRules", () => {
  test("accepts an email on its own", () => {
    expect(parseForm(form({ email: "ada@example.com" }), signUpEmailRules).ok).toBe(true);
  });

  test("requires a valid email", () => {
    const parsed = parseForm(form({ email: "ada@" }), signUpEmailRules);
    expect(!parsed.ok && parsed.state.fieldErrors.email).toBe("Enter a valid email address.");
  });
});

describe("isAccountType", () => {
  test.each(["creator", "company"])("accepts %s", (value) => {
    expect(isAccountType(value)).toBe(true);
  });

  // A tampered role must fall back to creator, never make a nameless company.
  test.each(["operator", "", "COMPANY", "admin", undefined, null, 1])("rejects %s", (value) => {
    expect(isAccountType(value)).toBe(false);
  });
});

describe("MAX_COMPANY_NAME", () => {
  // Must match the limit companies.createOwn enforces, or the form accepts
  // names the backend then refuses.
  test("matches the backend limit", () => {
    expect(MAX_COMPANY_NAME).toBe(120);
  });
});
