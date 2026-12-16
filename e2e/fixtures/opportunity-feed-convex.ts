import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { useState } from "react";

/** Feed items shaped like `opportunities.discover`; no calls reach a Convex deployment. */
const DAY = 86_400_000;
const NO_MATCH = {
  isGreatMatch: false,
  matchedSkills: ["python"],
  missingSkills: [] as string[],
  matchedNiches: [] as string[],
  meetsFollowerMinimum: null as boolean | null,
  isEligible: true,
};
const now = Date.UTC(2026, 9, 1);

function brief(
  index: number,
  fields: {
    title: string;
    companyName: string;
    isGated: boolean;
    maxSlots?: number;
    numFilledSlots?: number;
    fixedFeeCents: number;
    cpmRateCents: number;
    application?: "pending";
    assignment?: "termsPending";
    isStarred?: boolean;
    niches?: string[];
    skills?: string[];
    minFollowerRange?: string;
    match?: Partial<typeof NO_MATCH>;
  },
) {
  return {
    _id: `opportunity${index}`,
    _creationTime: now - (index + 1) * 3 * DAY,
    description:
      "Plan, write and review code with an AI pair programmer. Create short, original videos showing practical workflows. ".repeat(
        index === 5 ? 20 : 1,
      ),
    usesAiReviewDefault: true,
    maxSlots: fields.maxSlots ?? 10,
    numFilledSlots: fields.numFilledSlots ?? 0,
    deadline: now + (index + 2) * 7 * DAY,
    status: "open",
    paymentCapCents: 450_000,
    contentRequirements: "Create 3 original videos per week, for 2 paid weeks, on X.",
    reviewPolicy: "Disclose the paid partnership. No medical claims.",
    niches: fields.niches ?? ["generative-ai-llms"],
    skills: fields.skills ?? ["python"],
    languages: ["english"],
    isStarred: fields.isStarred ?? false,
    application: fields.application
      ? { _id: `application${index}`, status: fields.application }
      : null,
    assignment: fields.assignment ? { _id: `assignment${index}`, status: fields.assignment } : null,
    ...fields,
    match: { ...NO_MATCH, ...fields.match },
  };
}

export const FEED = [
  brief(0, {
    title: "Claude Opus 5.5",
    companyName: "Anthropic",
    isGated: true,
    fixedFeeCents: 30_000,
    cpmRateCents: 250,
    application: "pending",
    isStarred: true,
  }),
  brief(1, {
    title: "GPT-4 Turbo",
    companyName: "OpenAI",
    isGated: false,
    maxSlots: 20,
    numFilledSlots: 8,
    fixedFeeCents: 40_000,
    cpmRateCents: 300,
    assignment: "termsPending",
  }),
  brief(2, {
    title: "Bard AI",
    companyName: "Google",
    isGated: false,
    numFilledSlots: 7,
    fixedFeeCents: 50_000,
    cpmRateCents: 400,
    match: { isGreatMatch: true, matchedNiches: ["generative-ai-llms"] },
  }),
  brief(3, {
    title: "v0 by Vercel",
    companyName: "Vercel",
    isGated: false,
    maxSlots: 15,
    numFilledSlots: 15,
    fixedFeeCents: 35_000,
    cpmRateCents: 275,
  }),
  brief(4, {
    title: "Copilot Workspace",
    companyName: "GitHub",
    isGated: true,
    fixedFeeCents: 45_000,
    cpmRateCents: 325,
    minFollowerRange: "50k-100k",
    skills: ["python", "typescript"],
    match: {
      missingSkills: ["typescript"],
      meetsFollowerMinimum: false,
      isEligible: false,
    },
  }),
  brief(5, {
    title: "Figma Make with a much longer title than fits",
    companyName: "Figma",
    isGated: false,
    maxSlots: 5,
    numFilledSlots: 3,
    fixedFeeCents: 40_000,
    cpmRateCents: 300,
  }),
];

function params() {
  return new URLSearchParams(location.search);
}

// `?paged`: paginated feed; counts loads on `window.loadMoreCalls`.
const PAGE = 6;
const PAGED_FEED = Array.from({ length: 4 * PAGE }, (_, i) => ({
  ...FEED[i % FEED.length],
  _id: `paged${i}`,
  title: `Paged brief ${i + 1}`,
}));

export function usePaginatedQuery(reference: FunctionReference<"query">, args: unknown) {
  const [pages, setPages] = useState(1);
  if (args !== "skip" && params().has("paged")) {
    const results = PAGED_FEED.slice(0, pages * PAGE);
    return {
      results,
      status: results.length < PAGED_FEED.length ? "CanLoadMore" : "Exhausted",
      loadMore() {
        const w = window as unknown as { loadMoreCalls?: number };
        w.loadMoreCalls = (w.loadMoreCalls ?? 0) + 1;
        setPages((n) => n + 1);
      },
    };
  }
  if (args === "skip") return { results: [], status: "LoadingFirstPage", loadMore() {} };
  if (params().has("loading")) return { results: [], status: "LoadingFirstPage", loadMore() {} };
  if (params().has("empty")) return { results: [], status: "Exhausted", loadMore() {} };
  // A search or filter that matches nothing.
  const filters = args as { search?: string; niches?: string[]; applied?: boolean };
  if (filters.search || filters.niches) return { results: [], status: "Exhausted", loadMore() {} };
  const name = getFunctionName(reference);
  const listed = name === "opportunities:listStarred" ? FEED.filter((o) => o.isStarred) : FEED;
  // Like the server: any application counts as applied; a claimed spot alone doesn't.
  const results =
    filters.applied === undefined
      ? listed
      : listed.filter((o) => (o.application !== null) === filters.applied);
  return { results, status: "Exhausted", loadMore() {} };
}

export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  switch (getFunctionName(reference)) {
    case "opportunities:get": {
      if (args === "skip") return undefined;
      const { opportunityId } = args as { opportunityId: string };
      const found = FEED.find((o) => o._id === opportunityId);
      // Like the server: a missing or hidden opportunity reads as not found.
      if (!found) throw new ConvexError({ code: "not_found", reason: "opportunity" });
      return found;
    }
    // The pending application behind the first brief's "View application".
    case "applications:getMineDetail": {
      if (args === "skip") return undefined;
      const { companyName, ...opportunity } = FEED[0];
      return {
        applicationId: "application0",
        status: "pending",
        submittedAt: Date.UTC(2026, 8, 28, 12),
        note: "I post weekly Claude walkthroughs to 40k followers.",
        canAccept: false,
        canDecline: false,
        termsRequired: true,
        opportunity: { ...opportunity, companyName },
      };
    }
    case "niches:list":
      return [
        { name: "generative-ai-llms", label: "Generative AI & LLMs" },
        {
          name: "developer-tools-productivity",
          label: "Developer Tools & Productivity",
        },
      ];
    case "skills:list":
      return [
        { name: "python", label: "Python" },
        { name: "typescript", label: "TypeScript" },
      ];
    case "languages:list":
      return [{ name: "english", label: "English" }];
    default:
      return undefined;
  }
}

export function useMutation() {
  const mutation = Object.assign(
    async () => {
      if (params().has("star-error")) throw new ConvexError({ code: "not_synced" });
      return null;
    },
    {
      withOptimisticUpdate: () => mutation,
    },
  );
  return mutation;
}

export function useAction() {
  // Company media never loads here, so cards show the banner placeholder.
  return () => new Promise(() => {});
}
