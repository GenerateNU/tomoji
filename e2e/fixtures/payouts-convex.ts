import { useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import type { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

type Payout = FunctionReturnType<typeof api.payouts.listForCompany>["page"][number];

// Scenarios: `ready` (admin, card saved), `missing` / `expired` (no usable card),
// `member` (not an admin), `empty` (nothing to pay), `loading`, `failed` (a paid
// payout whose charge was declined), `many` (more payable rows than the first
// page holds), `gone` (a past payout to a creator who was deactivated).
const scenario = new URLSearchParams(location.search).get("scenario") ?? "ready";
const DAY = 86_400_000;
const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const NOW = Date.parse("2026-11-02T15:00:00Z");

const creators: Record<string, { firstName: string; lastName: string }> = {
  "creator-julia": { firstName: "Julia", lastName: "Rowniewski" },
  "creator-abby": { firstName: "Abby", lastName: "Stevenson" },
  "creator-zahra": { firstName: "Zahra", lastName: "Wibisana" },
  "creator-cole": { firstName: "Cole", lastName: "Abrams" },
};

let nextId = 0;
function payout(
  creator: string,
  campaignTitle: string,
  amount: number,
  cpmRateCents: number,
  extra: Partial<Payout> = {},
): Payout {
  const id = nextId++;
  return {
    _id: `payout-${id}` as Id<"payouts">,
    _creationTime: NOW - id,
    assignmentId: `k17assignment${id}` as Id<"assignments">,
    deliverableId: `deliverable-${id}` as Id<"deliverables">,
    creatorId: creator as Id<"creators">,
    companyId: "company" as Id<"companies">,
    campaignId: "campaign" as Id<"campaigns">,
    postId: `post-${id}` as Id<"posts">,
    amount,
    currency: "usd",
    reviewRequestedAt: NOW - DAY,
    approvalDueAt: NOW + 2 * DAY,
    approvalStatus: "pending",
    paymentStatus: "notStarted",
    review: { hasOpenDispute: false, canApprove: scenario !== "member" },
    campaignTitle,
    creatorName:
      `${creators[creator]?.firstName ?? ""} ${creators[creator]?.lastName ?? ""}`.trim(),
    cpmRateCents,
    fixedFeeCents: 5_000,
    earnings: { variableCents: amount - 5_000, fixedCents: 5_000 },
    paymentIssue: null,
    openDisputeId: null,
    ...extra,
  };
}

let pending: Payout[] =
  scenario === "empty"
    ? []
    : [
        payout("creator-julia", "Claude Sonnet 5.5", 30_000, 400),
        payout("creator-julia", "Claude Sonnet 5.5", 50_000, 500),
        payout("creator-abby", "Claude Sonnet 5.5", 25_000, 300),
        payout("creator-zahra", "Claude Opus 5.5", 25_000, 300, {
          review: { hasOpenDispute: true, canApprove: false },
          openDisputeId: "dispute-zahra" as Id<"disputes">,
        }),
        ...(scenario === "many"
          ? Array.from({ length: 30 }, () => payout("creator-cole", "Claude Opus 5.5", 1_000, 200))
          : []),
      ];
// Unpaid rows the table has loaded: 25 a page, like the real query.
let pendingLoaded = 25;
const paid = (creator: string, title: string, amount: number, rate: number) =>
  payout(creator, title, amount, rate, {
    approvalStatus: "approved",
    approvedAt: NOW - 4 * DAY,
    approvalSource: "company",
    paymentStatus: "transferred",
    transferredAt: Date.parse("2026-10-30T15:00:00Z"),
    review: { hasOpenDispute: false, canApprove: false },
  });
let approved: Payout[] =
  scenario === "empty"
    ? []
    : [
        paid("creator-cole", "Claude Opus 5.5", 40_000, 450),
        paid("creator-abby", "Claude Sonnet 5.5", 25_000, 300),
        payout("creator-zahra", "Claude Opus 5.5", 25_000, 300, {
          approvalStatus: "approved",
          approvedAt: NOW - DAY,
          approvalSource: "automatic",
          paymentStatus: "processing",
          review: { hasOpenDispute: false, canApprove: false },
        }),
        ...(scenario === "failed"
          ? [
              payout("creator-julia", "Claude Sonnet 5.5", 30_000, 400, {
                approvalStatus: "approved",
                approvedAt: NOW - DAY,
                approvalSource: "company",
                paymentStatus: "needsAttention",
                paymentIssue: "card_declined",
                review: { hasOpenDispute: false, canApprove: false },
              }),
              // Approved, then a dispute stopped the charge: held, not failed.
              payout("creator-cole", "Claude Opus 5.5", 4_340, 400, {
                approvalStatus: "approved",
                approvedAt: NOW - DAY,
                approvalSource: "company",
                paymentStatus: "needsAttention",
                paymentIssue: "payout_disputed",
                review: { hasOpenDispute: true, canApprove: false },
                openDisputeId: "dispute-cole" as Id<"disputes">,
              }),
            ]
          : []),
        // A charge the expired card couldn't cover: the expired banner speaks for it.
        ...(scenario === "expired"
          ? [
              payout("creator-julia", "Claude Sonnet 5.5", 30_000, 400, {
                approvalStatus: "approved",
                approvedAt: NOW - DAY,
                approvalSource: "company",
                paymentStatus: "needsAttention",
                paymentIssue: "company_card_expired",
                review: { hasOpenDispute: false, canApprove: false },
              }),
            ]
          : []),
        ...(scenario === "gone" ? [paid("creator-gone", "Claude Opus 5.5", 12_000, 300)] : []),
      ];

const card = { brand: "visa", last4: "4242", expMonth: 12, expYear: 2028 };

let version = 0;
const listeners = new Set<() => void>();
const update = () => {
  version++;
  listeners.forEach((listener) => listener());
};

export const fixture = {
  scenario,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  /** The reason the next mutation rejects with, to exercise error copy. */
  failWith: null as string | null,
  /** Hold payout and dispute calls until `release()` is called, to see in-progress states. */
  holding: false,
  /** Marks an approved payout paid, as Stripe's confirmation would. */
  confirmPaid: (payoutId: string) => {
    approved = approved.map((p) =>
      p._id === payoutId
        ? { ...p, paymentStatus: "transferred", transferredAt: NOW, paymentIssue: null }
        : p,
    );
    update();
  },
  /** Marks an approved payout's charge declined, as a failed Stripe charge would. */
  failCharge: (payoutId: string) => {
    approved = approved.map((p) =>
      p._id === payoutId
        ? { ...p, paymentStatus: "needsAttention", paymentIssue: "card_declined" }
        : p,
    );
    update();
  },
  /** The dispute the dispute modal last asked for. */
  openedDispute: null as string | null,
  release: () => {},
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

const sum = (rows: Payout[]) =>
  rows.length === 0 ? [] : [{ currency: "usd", amount: rows.reduce((t, p) => t + p.amount, 0) }];

/** Recorded outside render so the fake query stays pure in React's eyes. */
function noteOpenedDispute(disputeId: string) {
  fixture.openedDispute = disputeId;
}

export function useQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (args === "skip" || scenario === "loading") return undefined;
  // The dispute modal: remember which dispute it asked for, and answer with one.
  if (name === "disputes:get") {
    const { disputeId } = args as { disputeId: string };
    noteOpenedDispute(disputeId);
    return {
      _id: disputeId,
      _creationTime: Date.parse("2026-11-29T15:00:00Z"),
      companyName: "Anthropic",
      assignmentId: "k17assignment4",
      companyId: "company",
      creatorId: "creator-zahra",
      creatorName: "Zahra Wibisana",
      campaignId: "campaign",
      openedByRole: "company",
      actionNeeded: false,
      reason: "other",
      customReason: "Views look inflated",
      evidenceMediaIds: ["media-evidence", "media-evidence-2", "media-evidence-pdf"],
      description:
        "Views on this post jumped by about 30,000 between Nov 26 and 27 while likes and replies stayed flat.",
      status: "open",
    };
  }
  if (name === "stripeCustomers:me") {
    if (scenario === "missing") return { status: "missing", card: null };
    if (scenario === "expired") return { status: "expired", card: { ...card, expYear: 2025 } };
    return { status: "ready", card };
  }
  if (name === "payouts:companyTotals") {
    const transferred = approved.filter((p) => p.paymentStatus === "transferred");
    const owed = [...pending, ...approved.filter((p) => p.paymentStatus !== "transferred")];
    return { paidOut: sum(transferred), owed: sum(owed), isPartial: false };
  }
  if (name === "creators:get") {
    const { creatorId } = args as { creatorId: string };
    const creator = creators[creatorId];
    // A deactivated creator: the real query refuses the read.
    if (creator === undefined) {
      throw new ConvexError({ code: "not_found", message: "Not found", resource: "creator" });
    }
    return { ...creator, email: `${creator.firstName.toLowerCase()}@example.com` };
  }
  throw new Error(`Unexpected query ${name}`);
}

export function usePaginatedQuery(reference: FunctionReference<"query">, args: unknown) {
  useFixtureVersion();
  const name = getFunctionName(reference);
  if (name !== "payouts:listForCompany") throw new Error(`Unexpected paginated query ${name}`);
  if (scenario === "loading") {
    return { results: [], status: "LoadingFirstPage" as const, loadMore: () => {} };
  }
  const { tab } = args as { tab: "pending" | "approved" };
  if (tab === "approved") return { results: approved, status: "Exhausted" as const, loadMore };
  return {
    results: pending.slice(0, pendingLoaded),
    status: pending.length > pendingLoaded ? ("CanLoadMore" as const) : ("Exhausted" as const),
    loadMore,
  };
}

function loadMore(count: number) {
  pendingLoaded += count;
  update();
}

function approve(ids: Id<"payouts">[]) {
  const moving = pending.filter((p) => ids.includes(p._id) && p.review.canApprove);
  pending = pending.filter((p) => !moving.includes(p));
  approved = [
    ...moving.map((p) => ({
      ...p,
      approvalStatus: "approved" as const,
      approvedAt: NOW,
      paymentStatus: "processing" as const,
      review: { hasOpenDispute: false, canApprove: false },
    })),
    ...approved,
  ];
  return moving.map((p) => p._id);
}

function record(name: string) {
  return async (args: Record<string, unknown>) => {
    fixture.calls.push({ name, args });
    // Uploads go straight through; holding pauses the payout or dispute call itself.
    if (fixture.holding && !name.startsWith("media:")) {
      await new Promise<void>((resolve) => (fixture.release = resolve));
    }
    if (fixture.failWith !== null) {
      const reason = fixture.failWith;
      fixture.failWith = null;
      throw new ConvexError({ code: "invalid_state", message: "Invalid state", reason });
    }
    let result: unknown = null;
    if (name === "payouts:approve") approve([args.payoutId as Id<"payouts">]);
    if (name === "payouts:approveMany") {
      const ids = args.payoutIds as Id<"payouts">[];
      const done = approve(ids);
      result = {
        approved: done,
        skipped: ids
          .filter((id) => !done.includes(id))
          .map((payoutId) => ({ payoutId, reason: "payout_disputed" })),
      };
    }
    if (name === "payments:retry") {
      approved = approved.map((p) =>
        p._id === args.payoutId ? { ...p, paymentStatus: "queued", paymentIssue: null } : p,
      );
    }
    if (name === "disputes:create") {
      pending = pending.map((p) =>
        p.assignmentId === args.assignmentId
          ? {
              ...p,
              review: { hasOpenDispute: true, canApprove: false },
              openDisputeId: "dispute-1" as Id<"disputes">,
            }
          : p,
      );
      result = "dispute-1";
    }
    if (name === "stripeCustomers:setupPaymentMethod") result = { url: "#stripe-checkout" };
    // Evidence uploads: a grant to the fixture host (which answers any POST), then a media id.
    if (name === "media:requestUpload") {
      result = {
        url: "http://payouts.test/upload",
        fields: {},
        uploadId: "upload-1",
        expiresAt: Date.now() + 3_600_000,
      };
    }
    if (name === "media:completeUpload") result = { mediaId: "media-1" };
    // A dispute's evidence: a 1×1 PNG.
    if (name === "media:getDisputeEvidence" && args.mediaId === "media-evidence-pdf") {
      result = {
        bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer,
        contentType: "application/pdf",
      };
    } else if (name === "media:getDisputeEvidence") {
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
