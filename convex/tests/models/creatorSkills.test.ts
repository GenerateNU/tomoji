/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { listCreatorSkills, updateCreatorSkills } from "../../models/creatorSkills";
import { MAX_SKILLS, SKILLS } from "../../models/skills";
import schema from "../../schema";
import { expectApiError, seedCreatorId } from "../helpers";

const modules = import.meta.glob("../../**/*.ts");

describe("updateCreatorSkills", () => {
  test("replaces and clears skills in selection order without duplicates or affecting another creator", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_owner");
    const otherId = await seedCreatorId(t, "skills_other");
    await t.run(async (ctx) => {
      await updateCreatorSkills(ctx, otherId, ["python"]);
      await updateCreatorSkills(ctx, creatorId, ["react"]);
      await updateCreatorSkills(ctx, creatorId, ["TypeScript", "C++", "typescript"]);
      await updateCreatorSkills(ctx, creatorId, ["typescript", "c-plus-plus"]);
    });

    expect(await t.run((ctx) => listCreatorSkills(ctx, creatorId))).toEqual([
      "typescript",
      "c-plus-plus",
    ]);
    expect(await t.run((ctx) => ctx.db.query("creatorSkills").take(10))).toHaveLength(3);
    await t.run((ctx) => updateCreatorSkills(ctx, creatorId, []));
    expect(await t.run((ctx) => listCreatorSkills(ctx, creatorId))).toEqual([]);
    expect(await t.run((ctx) => listCreatorSkills(ctx, otherId))).toEqual(["python"]);
  });

  test(`stores up to ${MAX_SKILLS} skills in selection order`, async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_many");
    const skills = SKILLS.slice(0, MAX_SKILLS)
      .map((skill) => skill.name)
      .reverse();
    expect(await t.run((ctx) => updateCreatorSkills(ctx, creatorId, skills))).toEqual(skills);
    expect(await t.run((ctx) => listCreatorSkills(ctx, creatorId))).toEqual(skills);
  });

  test(`refuses more than ${MAX_SKILLS} skills without changing the selection`, async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_too_many");
    await t.run((ctx) => updateCreatorSkills(ctx, creatorId, ["python"]));
    const before = await t.run((ctx) => ctx.db.query("creatorSkills").take(50));
    const tooMany = SKILLS.slice(0, MAX_SKILLS + 1).map((skill) => skill.name);
    await expectApiError(
      () => t.run((ctx) => updateCreatorSkills(ctx, creatorId, tooMany)),
      "invalid_state",
      "too_many_skills",
    );
    expect(await t.run((ctx) => ctx.db.query("creatorSkills").take(50))).toEqual(before);
  });

  test(`replacing clears legacy selections beyond ${MAX_SKILLS}`, async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_legacy");
    const otherId = await seedCreatorId(t, "skills_legacy_other");
    const legacy = SKILLS.slice(0, MAX_SKILLS + 5).map((skill) => skill.name);
    await t.run(async (ctx) => {
      for (const name of legacy) await ctx.db.insert("creatorSkills", { creatorId, name });
      await updateCreatorSkills(ctx, otherId, ["rust"]);
    });

    await t.run((ctx) => updateCreatorSkills(ctx, creatorId, ["go"]));

    const rows = await t.run((ctx) => ctx.db.query("creatorSkills").take(50));
    expect(rows.map(({ creatorId, name }) => ({ creatorId, name }))).toEqual(
      expect.arrayContaining([
        { creatorId, name: "go" },
        { creatorId: otherId, name: "rust" },
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  test("invalid replacement leaves the existing selection unchanged", async () => {
    const t = convexTest(schema, modules);
    const creatorId = await seedCreatorId(t, "skills_invalid");
    await t.run((ctx) => updateCreatorSkills(ctx, creatorId, ["python"]));
    const before = await t.run((ctx) => ctx.db.query("creatorSkills").take(10));
    await expectApiError(
      () => t.run((ctx) => updateCreatorSkills(ctx, creatorId, ["unknown"])),
      "invalid_state",
      "invalid_skill",
    );
    expect(await t.run((ctx) => ctx.db.query("creatorSkills").take(10))).toEqual(before);
  });
});
