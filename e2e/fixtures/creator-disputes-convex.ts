import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

type Dispute = FunctionReturnType<typeof api.disputes.get>;
type AssignmentOption = FunctionReturnType<typeof api.assignments.searchMine>[number];

// Scenarios: `ready` (disputes on both tabs), `empty` (no disputes).
const scenario = new URLSearchParams(location.search).get("scenario") ?? "ready";

const companies = {
  anthropic: { companyId: "company-anthropic" as Id<"companies">, companyName: "Anthropic" },
  northwind: { companyId: "company-northwind" as Id<"companies">, companyName: "Northwind" },
};

// Two assignments with Anthropic, one with Northwind. None has a logo, so rows show initials.
const assignments: AssignmentOption[] = [
  {
    assignmentId: "assignment-opus" as Id<"assignments">,
    ...companies.anthropic,
    opportunityTitle: "Claude Opus 5.5",
    deliverableTitle: "Before vs. After: Messy Interview Notes to a Resume",
    status: "active",
  },
  {
    assignmentId: "assignment-sonnet" as Id<"assignments">,
    ...companies.anthropic,
    opportunityTitle: "Claude Sonnet 5.5",
    deliverableTitle: "Three prompts that saved me an hour",
    status: "completed",
  },
  {
    assignmentId: "assignment-northwind" as Id<"assignments">,
    ...companies.northwind,
    opportunityTitle: "Northwind desk setup",
    deliverableTitle: "My desk setup in 60 seconds",
    status: "active",
  },
];

let nextId = 0;
function dispute(
  company: keyof typeof companies,
  title: string,
  createdAt: string,
  extra: Partial<Dispute> = {},
): Dispute {
  const id = nextId++;
  return {
    _id: `dispute-${id}` as Id<"disputes">,
    _creationTime: Date.parse(createdAt),
    assignmentId: `assignment-${company}` as Id<"assignments">,
    companyId: companies[company].companyId,
    companyName: companies[company].companyName,
    creatorId: "creator-linda" as Id<"creators">,
    creatorName: "Linda Alvarez",
    campaignId: "campaign" as Id<"campaigns">,
    openedByRole: "creator",
    reason: "other",
    customReason: title,
    description: "My payment for the launch video never arrived.",
    status: "open",
    actionNeeded: false,
    ...extra,
  } as Dispute;
}

const reviewerEmail = "jordan.ellis@ohani.com";

let open: Dispute[] =
  scenario === "empty"
    ? []
    : [
        // The company opened it and an admin claimed it, so the creator has a part to play.
        dispute("anthropic", "Disclosure was missing", "2026-12-01T15:00:00Z", {
          openedByRole: "company",
          actionNeeded: true,
          reviewerEmail,
        }),
        // The creator opened it; nobody has claimed it yet.
        dispute("northwind", "Payment not received", "2026-11-29T15:00:00Z"),
      ];
const past: Dispute[] =
  scenario === "empty"
    ? []
    : [
        dispute("anthropic", "Payout amount is wrong", "2026-10-16T15:00:00Z", {
          status: "resolved",
          resolvedAt: Date.parse("2026-11-20T15:00:00Z"),
          reviewerEmail,
          outcome: "approved",
        } as Partial<Dispute>),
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
  if (name === "disputes:get") {
    const { disputeId } = args as { disputeId: string };
    return [...open, ...past].find((d) => d._id === disputeId);
  }
  if (name === "assignments:searchMine") {
    // Like the server: company name or opportunity title, optionally within one company.
    const { search = "", companyId } = args as { search?: string; companyId?: string };
    const needle = search.trim().toLowerCase();
    return assignments.filter(
      (a) =>
        (companyId === undefined || a.companyId === companyId) &&
        (a.companyName.toLowerCase().includes(needle) ||
          a.opportunityTitle.toLowerCase().includes(needle)),
    );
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
      const company =
        assignment.companyId === companies.anthropic.companyId ? "anthropic" : "northwind";
      const created = dispute(company, String(args.customReason), "2026-12-05T15:00:00Z", {
        assignmentId: assignment.assignmentId,
        description: String(args.description),
      });
      open = [created, ...open];
      result = created._id;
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
