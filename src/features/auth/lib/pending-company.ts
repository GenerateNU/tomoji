import { cookies } from "next/headers";
import { MAX_COMPANY_NAME } from "./rules";

/**
 * The company name a signup asked for, held until the account exists and can
 * create it. Verifying an email happens in between, so it cannot live in
 * component state, and httpOnly keeps it out of page HTML.
 */
const COOKIE = "tomoji-pending-company";

export async function savePendingCompany(name: string): Promise<void> {
  (await cookies()).set(COOKIE, name, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 30 * 60,
  });
}

export async function readPendingCompany(): Promise<string | null> {
  const value = (await cookies()).get(COOKIE)?.value?.trim();
  if (!value || value.length > MAX_COMPANY_NAME) return null;
  return value;
}

export async function clearPendingCompany(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
