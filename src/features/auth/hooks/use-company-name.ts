"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { useEffect, useState } from "react";
import { MAX_COMPANY_NAME } from "../lib/rules";

/** Long enough that typing a name does not ask on every keystroke. */
const SETTLE_MS = 400;

export type CompanyNameStatus = "idle" | "checking" | "available" | "taken";

/**
 * Tells the signup form whether a company name is still free. The answer is
 * advisory — `createCompany` is what enforces it — so this only has to be
 * right often enough to save the user a wasted signup.
 */
export function useCompanyName(name: string): CompanyNameStatus {
  const trimmed = name.trim();
  const askable = trimmed !== "" && trimmed.length <= MAX_COMPANY_NAME;
  const [settled, setSettled] = useState(trimmed);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(trimmed), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [trimmed]);

  // Asking mid-word would answer about a name nobody is trying to use.
  const pending = settled !== trimmed;
  const available = useQuery(
    api.companies.nameAvailable,
    askable && !pending ? { name: trimmed } : "skip",
  );

  if (!askable) return "idle";
  if (pending || available === undefined) return "checking";
  return available ? "available" : "taken";
}
