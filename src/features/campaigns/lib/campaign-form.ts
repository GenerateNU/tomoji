import type { Doc } from "@convex/_generated/dataModel";

/** What the campaign form edits, as the inputs hold it. */
export type CampaignFormValues = {
  title: string;
  description: string;
  /** Dollars, as typed. */
  budget: string;
};

export type CampaignInput = Pick<Doc<"campaigns">, "title" | "description" | "budgetCents">;

export const DESCRIPTION_MAX_LENGTH = 1000;

export const EMPTY_CAMPAIGN_FORM: CampaignFormValues = {
  title: "",
  description: "",
  budget: "",
};

/** Pre-fills the editable details from a saved campaign. */
export function campaignFormValues(campaign: CampaignInput): CampaignFormValues {
  return {
    title: campaign.title,
    description: campaign.description,
    budget: (campaign.budgetCents / 100).toFixed(2),
  };
}

/**
 * Checks the form and converts it to the backend's shape, or returns a
 * message per field. Campaigns are launched and ended explicitly.
 */
export function parseCampaignForm(
  values: CampaignFormValues,
):
  | { input: CampaignInput; errors?: undefined }
  | { input?: undefined; errors: Partial<Record<keyof CampaignFormValues, string>> } {
  const errors: Partial<Record<keyof CampaignFormValues, string>> = {};
  if (values.title.trim() === "") errors.title = "Give the campaign a name.";
  if (values.description.trim() === "") errors.description = "Describe the campaign.";
  if (!/^\d+(\.\d{1,2})?$/.test(values.budget.trim())) {
    errors.budget = "Enter a budget in dollars, like 5000 or 5000.00.";
  }
  if (Object.keys(errors).length > 0) return { errors };
  return {
    input: {
      title: values.title.trim(),
      description: values.description.trim(),
      budgetCents: Math.round(Number(values.budget.trim()) * 100),
    },
  };
}
