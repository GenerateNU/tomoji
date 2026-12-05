/**
 * The stepper's labels, in order. The company names itself during signup, so
 * the flow opens on what it does rather than asking for basics again.
 */
export const COMPANY_LABELS = ["Description", "Profile photo"] as const;

export type CompanySlug = "description" | "profile-photo";

/** Which stepper label each page is, so the two cannot drift apart. */
const LABEL_INDEX: Record<CompanySlug, number> = { description: 0, "profile-photo": 1 };

export function companyStepPath(slug: CompanySlug): string {
  return `/onboarding/company/${slug}`;
}

/** Where a company goes when it has onboarding left to do. */
export const COMPANY_ONBOARDING_START = companyStepPath("description");

export function companyStepIndex(slug: CompanySlug): number {
  return LABEL_INDEX[slug];
}
