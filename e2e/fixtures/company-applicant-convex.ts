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
  joinedAt: Date.UTC(2026, 10, 14),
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
