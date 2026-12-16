import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

type Dispute = FunctionReturnType<typeof api.disputes.get>;
type AssignmentOption = FunctionReturnType<typeof api.assignments.searchForCompany>[number];

// Scenarios: `ready` (admin), `member` (not an admin), `empty` (no disputes).
const scenario = new URLSearchParams(location.search).get("scenario") ?? "ready";
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const creators: Record<string, { firstName: string; lastName: string }> = {
  "creator-linda": { firstName: "Linda", lastName: "Alvarez" },
  "creator-marcus": { firstName: "Marcus", lastName: "Lee" },
  "creator-riley": { firstName: "Riley", lastName: "Chen" },
  "creator-jonah": { firstName: "Jonah", lastName: "Park" },
};
const fullName = (creatorId: string) =>
  `${creators[creatorId]!.firstName} ${creators[creatorId]!.lastName}`;

let nextId = 0;
function dispute(
  creatorId: string,
  title: string,
  createdAt: string,
  extra: Partial<Dispute> = {},
): Dispute {
  const id = nextId++;
  return {
    _id: `dispute-${id}` as Id<"disputes">,
    _creationTime: Date.parse(createdAt),
    assignmentId: `assignment-${creatorId}` as Id<"assignments">,
    companyId: "company" as Id<"companies">,
    companyName: "Anthropic",
    creatorId: creatorId as Id<"creators">,
    creatorName: fullName(creatorId),
    campaignId: "campaign" as Id<"campaigns">,
    openedByRole: "creator",
    reason: "other",
    customReason: title,
    description: "The caption was edited after approval and the #ad disclosure was removed.",
    status: "open",
    actionNeeded: false,
    creatorEmail: `${creatorId.replace("creator-", "")}@example.com`,
    ...extra,
  } as Dispute;
}

const reviewerEmail = "jordan.ellis@ohani.com";

const resolved = (outcome: "approved" | "denied" | "closed") =>
  ({
    status: "resolved",
    resolvedAt: Date.parse("2026-11-20T15:00:00Z"),
    reviewerEmail,
    outcome,
  }) as Partial<Dispute>;

let open: Dispute[] =
  scenario === "empty"
    ? []
    : [
        // An Ohani admin claimed it, so the company has to email both.
        dispute("creator-linda", "Post was removed or edited", "2026-12-01T15:00:00Z", {
          actionNeeded: true,
          reviewerEmail,
        }),
        dispute("creator-marcus", "Views look inflated", "2026-11-29T15:00:00Z", {
          openedByRole: "company",
        }),
        dispute("creator-linda", "Payment amount is wrong", "2026-11-27T15:00:00Z"),
      ];
const past: Dispute[] =
  scenario === "empty"
    ? []
    : [
        dispute("creator-riley", "Post was removed or edited", "2026-10-16T15:00:00Z", {
          ...resolved("approved"),
          openedByRole: "company",
          evidenceMediaIds: ["media-1", "media-2"] as Id<"mediaUploads">[],
        }),
        dispute(
          "creator-marcus",
          "Post doesn't match the approved submission",
          "2026-10-25T15:00:00Z",
          {
            ...resolved("denied"),
            openedByRole: "company",
          },
        ),
        dispute("creator-jonah", "Something else", "2026-11-03T15:00:00Z", {
          ...resolved("closed"),
          openedByRole: "company",
          description: "Duplicate of an earlier report.",
        }),
      ];

// Linda has two assignments with the company; everyone else has one.
const assignments: AssignmentOption[] = [
  {
    assignmentId: "assignment-linda-launch" as Id<"assignments">,
    creatorId: "creator-linda" as Id<"creators">,
    creatorName: "Linda Alvarez",
    opportunityTitle: "Claude Sonnet 5.5 launch video",
    status: "active",
  },
  {
    assignmentId: "assignment-linda-code" as Id<"assignments">,
    creatorId: "creator-linda" as Id<"creators">,
    creatorName: "Linda Alvarez",
    opportunityTitle: "Claude Code walkthrough",
    status: "completed",
  },
  {
    assignmentId: "assignment-marcus" as Id<"assignments">,
    creatorId: "creator-marcus" as Id<"creators">,
    creatorName: "Marcus Lee",
    opportunityTitle: "Claude Opus 5.5 thread",
    status: "active",
  },
];

let version = 0;
const listeners = new Set<() => void>();
const update = () => {
  version++;
  listeners.forEach((listener) => listener());
};

export const fixture = {
  scenario,
  calls: [] as { name: string; args: Record<string, unknown> }[],
};

function useFixtureVersion() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
    () => version,
  );
}

export function useQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (args === "skip") return undefined;
  if (name === "disputes:counts") {
    return {
      open: { value: open.length, capped: false },
      resolved: { value: past.length, capped: false },
    };
  }
  if (name === "disputes:get") {
    // "slow-get": the single read never arrives, so only the clicked row can fill the modal.
    if (scenario === "slow-get") return undefined;
    const { disputeId } = args as { disputeId: string };
    return [...open, ...past].find((d) => d._id === disputeId);
  }
  if (name === "assignments:searchForCompany") {
    const needle = ((args as { creatorName?: string }).creatorName ?? "").toLowerCase();
    return assignments.filter((a) => a.creatorName.toLowerCase().includes(needle));
  }
  if (name === "creators:get") {
    const { creatorId } = args as { creatorId: string };
    const creator = creators[creatorId]!;
    return {
      ...creator,
      email: `${creator.firstName.toLowerCase()}@example.com`,
    };
  }
  throw new Error(`Unexpected query ${name}`);
}

export function usePaginatedQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (name !== "disputes:list") throw new Error(`Unexpected paginated query ${name}`);
  const { status } = args as { status: "open" | "resolved" };
  return {
    results: status === "open" ? open : past,
    status: "Exhausted" as const,
    loadMore: () => {},
  };
}

function record(name: string) {
  return async (args: Record<string, unknown>) => {
    fixture.calls.push({ name, args });
    let result: unknown = null;
    if (name === "disputes:create") {
      const assignment = assignments.find((a) => a.assignmentId === args.assignmentId)!;
      const created = dispute(
        assignment.creatorId,
        String(args.customReason),
        "2026-12-05T15:00:00Z",
        {
          openedByRole: "company",
          description: String(args.description),
        },
      );
      open = [created, ...open];
      result = created._id;
    }
    // Evidence uploads: a grant to the fixture host (which answers any POST), then a media id.
    if (name === "media:requestUpload") {
      result = {
        url: "http://disputes.test/upload",
        fields: {},
        uploadId: "upload-1",
        expiresAt: Date.now() + 3_600_000,
      };
    }
    if (name === "media:completeUpload") result = { mediaId: "media-new" };
    if (name === "media:getDisputeEvidence") {
      result = {
        bytes: Uint8Array.from(atob(TINY_PNG_BASE64), (c) => c.charCodeAt(0)).buffer,
        contentType: "image/png",
      };
    }
    update();
    return result;
  };
}

// One function per name, like Convex's stable hooks, so effects that depend on
// them don't rerun on every render.
const recorders = new Map<string, ReturnType<typeof record>>();
function recorder(name: string) {
  let fn = recorders.get(name);
  if (fn === undefined) {
    fn = record(name);
    recorders.set(name, fn);
  }
  return fn;
}

export function useMutation(reference: FunctionReference<"mutation">) {
  return recorder(getFunctionName(reference));
}

export function useAction(reference: FunctionReference<"action">) {
  return recorder(getFunctionName(reference));
}
