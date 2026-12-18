import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";

/**
 * The company's applications, shaped like `applications.listForCompany`; no
 * calls reach a Convex deployment. Nadia's account is deactivated, so her
 * profile queries throw the way `creators.get` and `creators.stats` do.
 */
const now = Date.now();
const DAY = 86_400_000;

const ROWS = [
  {
    applicationId: "application-ruth",
    creatorId: "creator-ruth",
    creatorName: "Ruth Okafor",
    opportunityId: "opportunity-teaser",
    opportunityTitle: "Teaser video",
    campaignTitle: "Spring launch",
    status: "pending",
    appliedAt: now - DAY,
  },
  {
    applicationId: "application-nadia",
    creatorId: "creator-nadia",
    creatorName: "Nadia Brooks",
    opportunityId: "opportunity-teaser",
    opportunityTitle: "Teaser video",
    campaignTitle: "Spring launch",
    status: "pending",
    appliedAt: now - 2 * DAY,
  },
];
const PAGE = {
  results: ROWS,
  status: "Exhausted",
  isLoading: false,
  loadMore() {},
};
const COUNTS = {
  applications: { count: 2, isCapped: false },
  offers: { count: 0, isCapped: false },
  archived: { count: 0, isCapped: false },
};
const RUTH = {
  creatorId: "creator-ruth",
  joinedAt: now - 200 * DAY,
  languages: [],
  niches: [],
  skills: [],
  additionalLinks: [],
  followerRange: "10k-50k",
};
const STATS = { posts: 3, averageLikes: 210 };
const APPLICATION = { note: "I'd film the launch day reaction." };
const EMPTY: never[] = [];

function creatorQuery(args: unknown, value: unknown) {
  if ((args as { creatorId: string }).creatorId === "creator-nadia") {
    throw new ConvexError({ code: "not_found", resource: "creator" });
  }
  return value;
}

export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  if (args === "skip") return undefined;
  switch (getFunctionName(reference)) {
    case "applications:tabCountsForCompany":
      return COUNTS;
    case "creators:get":
      return creatorQuery(args, RUTH);
    case "creators:stats":
      return creatorQuery(args, STATS);
    case "applications:get":
      return APPLICATION;
    case "countries:list":
    case "niches:list":
    case "skills:list":
    case "languages:list":
      return EMPTY;
    default:
      return undefined;
  }
}

export function useAction() {
  // Private media never loads here, so avatars show initials.
  return () => new Promise(() => {});
}

export function usePaginatedQuery() {
  return PAGE;
}

export { useMutation } from "./mutation-double";
