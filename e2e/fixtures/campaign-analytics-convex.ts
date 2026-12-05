import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { Doc, Id } from "@convex/_generated/dataModel";

export { useMutation } from "./mutation-double";

const campaign: Doc<"campaigns"> = {
  _id: "campaign1" as Id<"campaigns">,
  _creationTime: Date.parse("2026-09-01T00:00:00Z"),
  companyId: "company1" as Id<"companies">,
  createdBy: "member1" as Id<"companyUsers">,
  title: "Opus 5.5",
  description: "A creator campaign showcasing Opus 5.5.",
  status: "open",
  budgetCents: 2_500_000,
  startsAt: Date.parse("2026-09-01T00:00:00Z"),
  endsAt: Date.parse("2026-12-31T00:00:00Z"),
};
let version = 0;
const listeners = new Set<() => void>();

export const fixture = {
  mode: new URLSearchParams(location.search).get("scenario") ?? "company",
  queries: [] as { name: string; args: unknown }[],
  ready() {
    this.mode = "company";
    version++;
    listeners.forEach((listener) => listener());
  },
};

/** A local auth subscription; no authenticated connection or real campaign data. */
export function useConvexAuth() {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
  );
  return {
    isAuthenticated: !["auth", "signed-out"].includes(fixture.mode),
    isLoading: fixture.mode === "auth",
  };
}

/** Retains production identity and campaign-read contracts while recording actual reads. */
export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (name === "users:me") {
    if (fixture.mode === "unsynced") return { synced: false };
    return {
      synced: true,
      userId: "viewer" as Id<"users">,
      email: "company@example.com",
      firstName: "Dana",
      lastName: "Okafor",
      profilePictureMediaId: undefined,
      role: fixture.mode === "creator" ? "creator" : "company",
      orgId: "org",
      companyRole: "admin",
    };
  }
  if (name !== "campaigns:get") throw new Error(`Unexpected analytics query: ${name}`);
  if (!fixture.queries.some((query) => JSON.stringify(query.args) === JSON.stringify(args))) {
    fixture.queries.push({ name, args });
  }
  if (fixture.mode === "not-found")
    throw new ConvexError({ code: "not_found", reason: "campaign" });
  if (fixture.mode === "query-error")
    throw new ConvexError({ code: "upstream_failure", reason: "Private service detail" });
  return fixture.mode === "loading" ? undefined : campaign;
}
