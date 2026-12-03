/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { requireSeededUser, seedUser, type TestConvex } from "./helpers";
import { getUserByWorkosId } from "../models/users";

const modules = import.meta.glob("../**/*.ts");

const LATE = "2026-12-03T00:00:00.000Z";

type MembershipEventName =
  | "organization_membership.created"
  | "organization_membership.updated"
  | "organization_membership.deleted";

describe("organization membership webhooks", () => {
  beforeEach(() => {
    // Loading convex/auth.ts builds an AuthKit client, which insists on these.
    vi.stubEnv("WORKOS_API_KEY", "sk_test_tomoji");
    vi.stubEnv("WORKOS_CLIENT_ID", "client_test_tomoji");
    vi.stubEnv("WORKOS_WEBHOOK_SECRET", "whsec_test_tomoji");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** Delivers a membership webhook through the handler WorkOS events reach. */
  async function deliver(
    t: TestConvex,
    event: MembershipEventName,
    data: { subject: string; role?: string; status?: string; updatedAt: string },
  ) {
    await t.mutation(internal.auth.authKitEvent, {
      event,
      data: {
        id: "om_auth",
        userId: data.subject,
        organizationId: "org_auth",
        role: { slug: data.role ?? "admin" },
        status: data.status ?? "active",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: data.updatedAt,
      },
    });
  }

  /** The company already exists, as WorkOS membership events carry no organization name. */
  async function seedMember(t: TestConvex, subject: string, withMembership = false) {
    await seedUser(t, { subject: "auth_owner", org: { id: "org_auth", role: "admin" } });
    await seedUser(t, withMembership ? { subject, org: { id: "org_auth" } } : { subject });
  }

  async function storedMembership(t: TestConvex, subject: string) {
    const rows = await t.run(async (ctx) => {
      const user = await getUserByWorkosId(ctx, subject);
      return await ctx.db
        .query("companyUsers")
        .withIndex("by_userId", (q) => q.eq("userId", user!._id))
        .collect();
    });
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  test("a deleted event with a role slug the app does not know still removes the member", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, "auth_unknown_role", true);

    await deliver(t, "organization_membership.deleted", {
      subject: "auth_unknown_role",
      role: "billing_contact",
      updatedAt: LATE,
    });

    expect(await storedMembership(t, "auth_unknown_role")).toMatchObject({
      isActive: false,
      workosMembershipDeleted: true,
    });
    expect(await requireSeededUser(t, "auth_unknown_role")).toMatchObject({
      isActive: false,
      deactivatedReason: "left_company",
    });
  });
});
