import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

type Dispute = FunctionReturnType<typeof api.disputes.get>;

// Scenarios: `ready` (an unclaimed queue), `mine` (this operator is reviewing).
const scenario = new URLSearchParams(location.search).get("scenario") ?? "ready";

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const OPERATOR_EMAIL = "jordan.ellis@ohani.com";

let nextId = 0;
function dispute(title: string, createdAt: string, extra: Partial<Dispute> = {}): Dispute {
  const id = nextId++;
  return {
    _id: `dispute-${id}` as Id<"disputes">,
    _creationTime: Date.parse(createdAt),
    assignmentId: `assignment-${id}` as Id<"assignments">,
    companyId: "company" as Id<"companies">,
    companyName: "Anthropic",
    creatorId: "creator-linda" as Id<"creators">,
    creatorName: "Linda Alvarez",
    creatorEmail: "linda@example.com",
    campaignId: "campaign" as Id<"campaigns">,
    openedByRole: "creator",
    reason: "other",
    customReason: title,
    description: "The caption was edited after approval and the #ad disclosure was removed.",
    status: "open",
    actionNeeded: false,
    ...extra,
  } as Dispute;
}

const open: Dispute[] = [
  // Two files attached, so the gallery has more than one tile to step through.
  dispute("Post was removed or edited", "2026-12-01T15:00:00Z", {
    evidenceMediaIds: ["media-1", "media-2"] as Id<"mediaUploads">[],
    ...(scenario === "mine" ? { reviewerEmail: OPERATOR_EMAIL, actionNeeded: true } : {}),
  }),
  // Nothing attached, which the modal has to say rather than leave blank.
  dispute("Views look inflated", "2026-11-29T15:00:00Z", { openedByRole: "company" }),
];

export const fixture = {
  calls: [] as { name: string; args: unknown }[],
};

const listeners = new Set<() => void>();
const version = 0;
function useFixtureVersion() {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
  );
}

export function useConvexAuth() {
  return { isAuthenticated: true, isLoading: false };
}

export function useQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (args === "skip") return undefined;
  if (name === "users:me") {
    return { synced: true, role: "operator", _id: "operator-1", email: OPERATOR_EMAIL };
  }
  if (name === "disputes:get") {
    const { disputeId } = args as { disputeId: string };
    return open.find((item) => item._id === disputeId);
  }
  throw new Error(`Unexpected query ${name}`);
}

export function usePaginatedQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (name !== "disputes:list") throw new Error(`Unexpected paginated query ${name}`);
  const { status } = args as { status: "open" | "resolved" };
  return {
    results: status === "open" ? open : [],
    status: "Exhausted" as const,
    loadMore: () => {},
  };
}

function record(name: string) {
  return async (args: Record<string, unknown>) => {
    fixture.calls.push({ name, args });
    if (name === "media:getDisputeEvidence") {
      // Real bytes, so the tile resolves to an image rather than sitting on its
      // placeholder; the gallery is what this fixture exists to exercise.
      const binary = atob(TINY_PNG_BASE64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return { bytes: bytes.buffer, contentType: "image/png" };
    }
    return null;
  };
}

export function useMutation(reference: FunctionReference<"mutation">) {
  return record(getFunctionName(reference));
}

export function useAction(reference: FunctionReference<"action">) {
  return record(getFunctionName(reference));
}
