/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { createCompany } from "../models/companies";
import schema from "../schema";

const modules = import.meta.glob("../**/*.ts");

async function withCompany(name: string) {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => await createCompany(ctx, { workosId: "org_taken", name }));
  return t;
}

describe("companies.nameAvailable", () => {
  test("answers a signed-out caller, because signup has no session yet", async () => {
    const t = convexTest(schema, modules);

    expect(await t.query(api.companies.nameAvailable, { name: "Acme" })).toBe(true);
  });

  test.each(["Acme", "acme", "  ACME  ", "ACME   "])("reports %j as taken", async (name) => {
    const t = await withCompany("Acme");

    expect(await t.query(api.companies.nameAvailable, { name })).toBe(false);
  });

  test("leaves a name that only shares a root available", async () => {
    const t = await withCompany("Acme");

    expect(await t.query(api.companies.nameAvailable, { name: "Acme Inc" })).toBe(true);
  });

  test.each(["", "   "])("reports a blank name %j as unavailable", async (name) => {
    const t = convexTest(schema, modules);

    expect(await t.query(api.companies.nameAvailable, { name })).toBe(false);
  });

  test("reports an over-long name as unavailable without looking it up", async () => {
    const t = convexTest(schema, modules);

    expect(await t.query(api.companies.nameAvailable, { name: "a".repeat(121) })).toBe(false);
  });
});
