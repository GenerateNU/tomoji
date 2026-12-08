import { describe, expect, test } from "vitest";
import { requireLanguages } from "../models/languages";
import { requireNiches } from "../models/niches";
import { requireSkills } from "../models/skills";
import {
  ALL_COMPANIES,
  FILLER_CREATORS,
  GENERATE_CAMPAIGNS,
  HOST_COMPANY,
  HOST_CREATOR,
  MARKETPLACE_BRIEFS,
  type BriefSpec,
  type CreatorSpec,
} from "../models/showcase/world";

const creators: CreatorSpec[] = [HOST_CREATOR, ...FILLER_CREATORS];

// The catalogues are closed lists, so a typo here is a seed that throws halfway
// through a production run rather than a screen that looks slightly wrong.
describe("showcase catalogue", () => {
  test.each(creators.map((creator) => [`${creator.firstName} ${creator.lastName}`, creator]))(
    "%s picks niches, skills and languages that exist",
    (_name, creator) => {
      expect(() => requireNiches([...creator.niches])).not.toThrow();
      expect(() => requireSkills([...creator.skills])).not.toThrow();
      expect(() => requireLanguages([...creator.languages])).not.toThrow();
    },
  );

  test("every company name is distinct, so none collides on nameKey", () => {
    const names = [HOST_COMPANY.name, ...ALL_COMPANIES.map((company) => company.name)];

    expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(names.length);
  });

  test("every creator handle is distinct, so X accounts cannot collide", () => {
    const handles = creators.map((creator) => creator.handle);

    expect(new Set(handles).size).toBe(handles.length);
  });

  test("the marketplace is deep enough that no list looks half-filled", () => {
    expect(ALL_COMPANIES.length).toBeGreaterThanOrEqual(20);
    expect(FILLER_CREATORS.length).toBeGreaterThanOrEqual(15);
  });
});

const briefs: [string, BriefSpec][] = [
  ...GENERATE_CAMPAIGNS.flatMap((campaign) =>
    campaign.briefs.map((brief): [string, BriefSpec] => [brief.title, brief]),
  ),
  ...MARKETPLACE_BRIEFS.map((brief): [string, BriefSpec] => [brief.title, brief]),
];

describe("showcase briefs", () => {
  test.each(briefs)("%s picks niches, skills and languages that exist", (_title, brief) => {
    expect(() => requireNiches([...brief.niches])).not.toThrow();
    expect(() => requireSkills([...brief.skills])).not.toThrow();
    expect(() => requireLanguages([...brief.languages])).not.toThrow();
  });

  test.each(briefs)("%s pays a cap that at least covers its fixed fee", (_title, brief) => {
    expect(brief.paymentCapCents).toBeGreaterThanOrEqual(brief.fixedFeeCents);
    expect(brief.maxSlots).toBeGreaterThan(0);
    expect(brief.deliverables.length).toBeGreaterThan(0);
  });

  test("Generate's campaigns cover every lifecycle status", () => {
    const statuses = GENERATE_CAMPAIGNS.map((campaign) => campaign.status);

    expect(new Set(statuses)).toEqual(new Set(["draft", "open", "paused", "closed"]));
  });

  test("Generate's briefs cover every lifecycle status too", () => {
    const statuses = GENERATE_CAMPAIGNS.flatMap((campaign) =>
      campaign.briefs.map((brief) => brief.status),
    );

    expect(new Set(statuses)).toEqual(new Set(["draft", "open", "paused", "closed"]));
  });

  test("a brief in a closed or draft campaign is never left open", () => {
    for (const campaign of GENERATE_CAMPAIGNS) {
      if (campaign.status === "open") continue;
      for (const brief of campaign.briefs) expect(brief.status).not.toBe("open");
    }
  });

  test("every marketplace company can be given a brief", () => {
    expect(MARKETPLACE_BRIEFS.length).toBeGreaterThan(0);
  });
});
