import { getFunctionName, type FunctionReference } from "convex/server";

/**
 * One applicant as the company sees them, shaped like `creators.get`,
 * `creators.stats` and `applications.get`; no calls reach a Convex deployment.
 *
 * Query flags come from the URL so each test picks its case:
 * `?stats=loading` holds the figures in flight, `?stats=none` serves a creator
 * nothing has measured yet, `?followers=none` clears the self-reported range.
 */
const flags = new URLSearchParams(location.search);

const CREATOR = {
  creatorId: "creator-1",
  joinedAt: Date.UTC(2026, 10, 14, 12),
  firstName: "Jake",
  lastName: "Shane",
  email: "jake@example.test",
  followerRange: flags.get("followers") === "none" ? undefined : "100k-500k",
  additionalLinks: [],
  countryOfResidence: "US",
  niches: ["developer-tools"],
  skills: ["short-form-video"],
  languages: ["english"],
  githubLink: "https://github.com/jakeshane",
};

const STATS =
  flags.get("stats") === "none"
    ? { posts: 0, averageLikes: null }
    : { posts: 128, averageLikes: 1_422 };

/** The company Applications list (`?screen=list`; `?empty` for a company with none). */
const DAY = 86_400_000;
const ROWS = [
  {
    creatorName: "Abby Stevenson",
    status: "pending",
    appliedAt: Date.UTC(2026, 11, 2, 12),
  },
  {
    creatorName: "Riley Chen",
    status: "offered",
    appliedAt: Date.UTC(2026, 10, 27, 12),
  },
  {
    creatorName: "Priya Raman",
    status: "accepted",
    appliedAt: Date.UTC(2026, 10, 15, 12),
  },
  {
    creatorName: "Tomas Vrba",
    status: "declined",
    appliedAt: Date.UTC(2026, 10, 24, 12),
  },
  {
    creatorName: "Sam Ortiz",
    status: "rejected",
    appliedAt: Date.UTC(2026, 10, 24, 12) - DAY,
  },
].map((row, index) => ({
  ...row,
  applicationId: `application-${index + 1}`,
  creatorId: `creator-${index + 1}`,
  opportunityId: "opportunity-1",
  opportunityTitle: "Launch day explainer",
  campaignTitle: "Opus 5.5",
}));
const TABS: Record<string, string[]> = {
  applications: ["pending"],
  offers: ["offered", "accepted"],
  archived: ["declined", "rejected"],
};
const ZERO = { count: 0, isCapped: false };
function count(...statuses: string[]) {
  return {
    count: ROWS.filter((row) => statuses.includes(row.status)).length,
    isCapped: false,
  };
}

// One object per tab: the page keeps results in state, so a fresh array each
// render would loop.
const COUNTS = flags.has("empty")
  ? { applications: ZERO, offers: ZERO, archived: ZERO }
  : {
      applications: count("pending"),
      offers: count("offered", "accepted"),
      archived: count("declined", "rejected"),
    };
const PAGES = new Map<string, unknown>();
export function usePaginatedQuery(_reference: unknown, args: { tab: string } | "skip") {
  const key = args === "skip" ? "skip" : args.tab;
  if (!PAGES.has(key)) {
    const results =
      args === "skip" || flags.has("empty")
        ? []
        : ROWS.filter((row) => TABS[args.tab]?.includes(row.status));
    PAGES.set(key, {
      results,
      status: "Exhausted",
      isLoading: false,
      loadMore() {},
    });
  }
  return PAGES.get(key);
}

function read(name: string): unknown {
  switch (name) {
    case "creators:get":
      return CREATOR;
    case "creators:stats":
      return flags.get("stats") === "loading" ? undefined : STATS;
    case "applications:get":
      return { note: "I've shipped three Claude walkthroughs this month." };
    case "countries:list":
      return [{ code: "US", name: "United States" }];
    case "niches:list":
      return [{ name: "developer-tools", label: "Developer tools" }];
    case "skills:list":
      return [{ name: "short-form-video", label: "Short-form video" }];
    case "languages:list":
      return [{ name: "english", label: "English" }];
    case "applications:tabCountsForCompany":
      return COUNTS;
    default:
      return undefined;
  }
}

export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true };
}

export function useQuery(reference: FunctionReference<"query">, args?: unknown) {
  if (args === "skip") return undefined;
  return read(getFunctionName(reference));
}

export { useMutation } from "./mutation-double";

export function useAction() {
  // Private media never loads here, so avatars show initials.
  return () => new Promise(() => {});
}
