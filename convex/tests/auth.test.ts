/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { requireSeededUser, seedUser } from "./helpers";

const modules = import.meta.glob("../**/*.ts");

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

  test("a deleted event with a role slug the app does not know still removes the member", async () => {
    const t = convexTest(schema, modules);
    // The company already exists, as WorkOS membership events carry no organization name.
    await seedUser(t, { subject: "auth_owner", org: { id: "org_auth", role: "admin" } });
    await seedUser(t, { subject: "auth_unknown_role", org: { id: "org_auth" } });

    await t.mutation(internal.auth.authKitEvent, {
      event: "organization_membership.deleted",
      data: {
        id: "om_auth",
        userId: "auth_unknown_role",
        organizationId: "org_auth",
        role: { slug: "billing_contact" },
        status: "active",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-12-03T00:00:00.000Z",
      },
    });

    expect(await requireSeededUser(t, "auth_unknown_role")).toMatchObject({
      isActive: false,
      deactivatedReason: "left_company",
    });
  });
});
