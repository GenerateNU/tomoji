import { describe, expect, it } from "vitest";
import {
  EMPTY_OPPORTUNITY_FORM,
  opportunityFormValues,
  parseOpportunityForm,
  parseOpportunityUpdate,
  paymentExample,
  validateOpportunityStep,
  type OpportunityFormValues,
} from "@/features/company-opportunities/lib/opportunity-form";

const HALF_HOUR = 1_800_000;
// Noon local time on Nov 14 2026.
const now = new Date(2026, 10, 14, 12).getTime();

const filled: OpportunityFormValues = {
  ...EMPTY_OPPORTUNITY_FORM,
  title: "  Opus 5.5 - Web Dev ",
  description: "Build a web app with Claude.",
  deadlineDate: "2026-12-01",
  isOpenToAll: false,
  contentRequirements: "Post a thread\nTag @claudeai",
  maxSlots: "10",
  niches: ["technology"],
  skills: ["web-development"],
  languages: [],
  minFollowerRange: "10k-50k",
  productAccessLink: "",
  fixedFee: "300",
  cpmRate: "3.50",
  paymentCap: "2000",
  reviewPolicy: "We review within 3 days.",
  usesAiReview: false,
  deliverables: [{ title: "X thread", description: "A thread about the build", criteria: "" }],
};

describe("parseOpportunityForm", () => {
  it("converts the form into create arguments", () => {
    const result = parseOpportunityForm(filled, { now });
    expect(result.errors).toBeUndefined();
    const input = result.input!;
    expect(input).toMatchObject({
      title: "Opus 5.5 - Web Dev",
      isGated: true,
      maxSlots: 10,
      fixedFeeCents: 30_000,
      cpmRateCents: 350,
      paymentCapCents: 200_000,
      minFollowerRange: "10k-50k",
      niches: ["technology"],
      usesAiReviewDefault: false,
      deliverables: [{ title: "X thread", description: "A thread about the build" }],
    });
    expect(input).not.toHaveProperty("productAccessLink");
  });

  it("puts the deadline at the end of the chosen day on the half-hour grid", () => {
    const { input } = parseOpportunityForm(filled, { now });
    expect(input!.deadline % HALF_HOUR).toBe(0);
    expect(input!.deadline).toBe(new Date(2026, 11, 2).getTime());
  });

  it("treats empty pay fields as zero and anyone-can-claim as ungated", () => {
    const { input } = parseOpportunityForm(
      { ...filled, fixedFee: "", cpmRate: "", paymentCap: "", isOpenToAll: true },
      { now },
    );
    expect(input).toMatchObject({
      fixedFeeCents: 0,
      cpmRateCents: 0,
      paymentCapCents: 0,
      isGated: false,
    });
  });

  it("won't save a draft whose cap is below the base payment", () => {
    const result = parseOpportunityForm({ ...filled, fixedFee: "300", paymentCap: "100" }, { now });
    expect(result.input).toBeUndefined();
    expect(result.errors).toHaveProperty("paymentCap");
  });

  it("turns criteria lines into ids the backend accepts", () => {
    const { input } = parseOpportunityForm(
      {
        ...filled,
        usesAiReview: true,
        deliverables: [
          { ...filled.deliverables[0], criteria: "Shows the app\n\n Tags @claudeai " },
        ],
      },
      { now },
    );
    expect(input!.deliverables![0].reviewCriteria).toEqual([
      { id: "criterion-1", description: "Shows the app" },
      { id: "criterion-2", description: "Tags @claudeai" },
    ]);
  });
});

describe("validateOpportunityStep", () => {
  it("names the basics that are missing", () => {
    const errors = validateOpportunityStep(EMPTY_OPPORTUNITY_FORM, "basics", { now });
    expect(Object.keys(errors).sort()).toEqual(["description", "title"]);
  });

  it("uses the hi-fi wording for missing basics and eligibility", () => {
    expect(validateOpportunityStep(EMPTY_OPPORTUNITY_FORM, "basics", { now })).toEqual({
      title: "Give your opportunity a name",
      description: "Add a description for your opportunity",
    });
    const errors = validateOpportunityStep(
      { ...filled, niches: [], skills: [], minFollowerRange: "", maxSlots: "", deadlineDate: "" },
      "application",
      { now },
    );
    expect(errors).toMatchObject({
      niches: "Select at least one niche",
      skills: "Select at least one skill",
      minFollowerRange: "Select a follower range",
      maxSlots: "Enter how many spots are available",
      deadlineDate: "Choose a deadline",
    });
  });

  it("requires the niches, skills and follower count creators are judged on", () => {
    const errors = validateOpportunityStep(
      { ...filled, niches: [], skills: [], minFollowerRange: "" },
      "application",
      { now },
    );
    expect(errors.niches).toBeDefined();
    expect(errors.skills).toBeDefined();
    expect(errors.minFollowerRange).toBeDefined();
  });

  it("rejects a deadline that has passed", () => {
    const errors = validateOpportunityStep(
      { ...filled, deadlineDate: "2026-11-13" },
      "application",
      {
        now,
      },
    );
    expect(errors.deadlineDate).toBeDefined();
  });

  it("does not cap a future opportunity deadline at a retired campaign end", () => {
    const legacyContext = {
      now,
      campaignEndsAt: new Date(2026, 10, 30).getTime(),
    };
    const errors = validateOpportunityStep(filled, "application", legacyContext);
    expect(errors.deadlineDate).toBeUndefined();
  });

  it("requires a deliverable with a title and description", () => {
    const errors = validateOpportunityStep(
      { ...filled, deliverables: [{ title: "", description: "", criteria: "" }] },
      "assignments",
      { now },
    );
    expect(errors["deliverables.0.title"]).toBeDefined();
    expect(errors["deliverables.0.description"]).toBeDefined();
  });

  it("rejects pay that isn't dollars and cents", () => {
    const errors = validateOpportunityStep(
      { ...filled, fixedFee: "abc", cpmRate: "1.234" },
      "payment",
      { now },
    );
    expect(Object.keys(errors).sort()).toEqual(["cpmRate", "fixedFee"]);
  });

  it("rejects a cap below the base payment", () => {
    const errors = validateOpportunityStep(
      { ...filled, fixedFee: "300", paymentCap: "100" },
      "payment",
      {
        now,
      },
    );
    expect(Object.keys(errors)).toEqual(["paymentCap"]);
  });

  it("accepts a cap above the base payment", () => {
    const errors = validateOpportunityStep(
      { ...filled, fixedFee: "300", paymentCap: "500" },
      "payment",
      {
        now,
      },
    );
    expect(errors).toEqual({});
  });

  it("rejects a product link that isn't a web address", () => {
    const errors = validateOpportunityStep(
      { ...filled, productAccessLink: "not a link" },
      "application",
      { now },
    );
    expect(errors.productAccessLink).toBeDefined();
  });

  it("asks for criteria on every deliverable before AI review is on", () => {
    const errors = validateOpportunityStep({ ...filled, usesAiReview: true }, "assignments", {
      now,
    });
    expect(errors["deliverables.0.criteria"]).toBeDefined();
  });
});

describe("opportunityFormValues", () => {
  it("round-trips a saved opportunity's brief", () => {
    const { input } = parseOpportunityForm(filled, { now });
    const values = opportunityFormValues({ ...input!, productAccessLink: undefined });
    expect(values).toMatchObject({
      title: "Opus 5.5 - Web Dev",
      deadlineDate: "2026-12-01",
      maxSlots: "10",
      fixedFee: "300.00",
      cpmRate: "3.50",
      isOpenToAll: false,
    });
  });
});

describe("parseOpportunityUpdate", () => {
  const saved = parseOpportunityForm(filled, { now }).input!;
  const original = opportunityFormValues({ ...saved, productAccessLink: "https://claude.ai" });

  it("sends only the fields that changed", () => {
    const result = parseOpportunityUpdate(
      { ...original, title: "Renamed", niches: ["technology", "education"] },
      original,
      { now },
    );
    expect(result.updates).toEqual({ title: "Renamed", niches: ["technology", "education"] });
  });

  it("clears an emptied link with null", () => {
    const result = parseOpportunityUpdate({ ...original, productAccessLink: "" }, original, {
      now,
    });
    expect(result.updates).toEqual({ productAccessLink: null });
  });

  it("refuses to strip the niches, skills or follower minimum", () => {
    const result = parseOpportunityUpdate(
      { ...original, niches: [], skills: [], minFollowerRange: "" },
      original,
      { now },
    );
    expect(result.updates).toBeUndefined();
    expect(Object.keys(result.errors!).sort()).toEqual(["minFollowerRange", "niches", "skills"]);
  });

  it("doesn't ask for deliverables, which change elsewhere", () => {
    const result = parseOpportunityUpdate({ ...original, maxSlots: "12" }, original, { now });
    expect(result.errors).toBeUndefined();
    expect(result.updates).toEqual({ maxSlots: 12 });
  });

  it("returns field errors instead of updates", () => {
    const result = parseOpportunityUpdate({ ...original, title: " " }, original, { now });
    expect(result.errors).toEqual({ title: expect.any(String) });
  });
});

describe("paymentExample", () => {
  const amounts = { fixedFee: "300", cpmRate: "3.50", paymentCap: "" };

  it("works the example through at 200K views", () => {
    expect(paymentExample({ ...amounts, paymentCap: "2,000" })).toBe(
      "Example: 200K views pays $300 + $700 CPM = $1,000, capped at $2,000.",
    );
  });

  it("still names a cap too high to bite", () => {
    expect(paymentExample({ ...amounts, paymentCap: "10,000" })).toContain("capped at $10,000");
  });

  it("shows no example while the cap is below the base payment", () => {
    // The form is showing that error, so a worked total would contradict it.
    expect(paymentExample({ ...amounts, paymentCap: "200" })).toBeNull();
  });

  it("names a cap that does bite", () => {
    expect(paymentExample({ ...amounts, paymentCap: "500" })).toContain("capped at $500");
  });

  it("says nothing without a base and a CPM", () => {
    expect(paymentExample({ fixedFee: "", cpmRate: "3", paymentCap: "500" })).toBeNull();
    expect(paymentExample({ fixedFee: "300", cpmRate: "x", paymentCap: "500" })).toBeNull();
  });

  it("leaves the cap out when there isn't one", () => {
    expect(paymentExample(amounts)).toBe("Example: 200K views pays $300 + $700 CPM = $1,000.");
  });
});
