import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readPendingCompany } from "@/features/auth/lib/pending-company";
import { PreparingScreen } from "@/features/onboarding/company/preparing-screen";

export const metadata: Metadata = { title: "Setting up · Tomoji" };

/** Reads the company name the signup held and hands it to the client to create. */
export default async function PreparingCompanyPage() {
  const companyName = await readPendingCompany();
  if (companyName === null) redirect("/");

  return <PreparingScreen companyName={companyName} />;
}
