import { describe, expect, test } from "vitest";
import { parseForm } from "@/features/auth/lib/form";
import { isAccountType, MAX_COMPANY_NAME, signUpRules } from "@/features/auth/lib/rules";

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
  accountType: "creator",
  companyName: "",
};

describe("signUpRules", () => {
  test("accepts a creator with no company name", () => {
    expect(parseForm(form(base), signUpRules).ok).toBe(true);
  });

  test("keeps the company name for a company", () => {
    const parsed = parseForm(
      form({ ...base, accountType: "company", companyName: "Acme Robotics" }),
      signUpRules,
    );
    expect(parsed.ok && parsed.data.companyName).toBe("Acme Robotics");
  });

  // parseForm checks every field in the rules, so the action owns this one.
  test("lets a blank company name through", () => {
    expect(parseForm(form({ ...base, accountType: "company" }), signUpRules).ok).toBe(true);
  });

  test("requires an account type", () => {
    const parsed = parseForm(form({ ...base, accountType: "" }), signUpRules);
    expect(!parsed.ok && parsed.state.fieldErrors.accountType).toBeTruthy();
  });

  test("never echoes the password back", () => {
    const parsed = parseForm(form({ ...base, accountType: "" }), signUpRules);
    expect(!parsed.ok && parsed.state.values.password).toBeUndefined();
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
