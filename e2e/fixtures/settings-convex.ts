import { useEffect, useState, useSyncExternalStore } from "react";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { measureProfileCompletion } from "../../convex/models/profileCompletion";
// Not a hook here: the feed fixture's useQuery is a plain lookup.
import { FEED, readQuery as readFeedQuery } from "./opportunity-feed-convex";
import { homeMutation, homePage, homeQuery } from "./creator-home-convex";

const OPPORTUNITY_POPUP_QUERIES = new Set([
  "opportunities:get",
  "niches:list",
  "skills:list",
  "languages:list",
]);

type Call = { name: string; args: Record<string, unknown> };
type Profile = FunctionReturnType<typeof api.creators.me>;
type XAccount = FunctionReturnType<typeof api.xAccounts.me>;

const listeners = new Set<() => void>();
let revision = 0;
let xAccount: XAccount = null;
let profile: Profile = {
  creatorId: "test-creator" as Id<"creators">,
  joinedAt: Date.UTC(2026, 10, 1),
  firstName: "Zahra",
  lastName: "Wibisana",
  email: "zahra@example.test",
  githubLink: "https://github.com/zahra",
  countryOfResidence: "ID",
  followerRange: "100k-500k",
  additionalLinks: [],
  niches: [],
  skills: [],
  languages: [],
};
type Invite = {
  _id: string;
  _creationTime: number;
  workosId: string;
  email: string;
  kind: "creator" | "companyUser" | "operator";
  companyId?: string;
  role?: "admin" | "member";
  expiresAt: number;
  company?: { companyId: string; name: string };
};

const DAY = 24 * 60 * 60 * 1000;
let invites: Invite[] = [
  {
    _id: "invite-1",
    _creationTime: Date.now() - 2 * DAY,
    workosId: "i_1",
    email: "nadia@example.test",
    kind: "creator",
    expiresAt: Date.now() + 5 * DAY,
  },
  {
    _id: "invite-2",
    _creationTime: Date.now() - 20 * DAY,
    workosId: "i_2",
    email: "lapsed@example.test",
    kind: "creator",
    expiresAt: Date.now() - DAY,
  },
  {
    _id: "invite-3",
    _creationTime: Date.now() - DAY,
    workosId: "i_3",
    email: "rico@acme.test",
    kind: "companyUser",
    companyId: "company-fixture",
    role: "admin",
    expiresAt: Date.now() + 6 * DAY,
    company: { companyId: "company-fixture", name: "Acme Tools" },
  },
  {
    _id: "invite-4",
    _creationTime: Date.now() - 3 * DAY,
    workosId: "i_4",
    email: "kai@ohani.test",
    kind: "operator",
    expiresAt: Date.now() + 4 * DAY,
  },
];

const calls: Call[] = [];
const queries: Call[] = [];
const failures = new Map<string, Error[]>();
const delays = new Map<string, { promise: Promise<void>; release: () => void }>();
const parameters = new URLSearchParams(location.search);
let session = {
  role: parameters.get("role") ?? "creator",
  companyRole: parameters.get("companyRole") ?? "admin",
  paymentStatus: parameters.get("paymentStatus") ?? "missing",
  isAuthenticated: !parameters.has("auth"),
  isLoading: parameters.get("auth") === "loading",
  synced: parameters.get("account") !== "unsynced",
  userLoading: parameters.get("account") === "loading",
  profileLoading: parameters.get("profile") === "loading",
  statsLoading: parameters.get("stats") === "loading",
  stats: parameters.get("stats") ?? "",
  activity: parameters.get("activity") ?? "",
  failedQuery: parameters.get("failedQuery") ?? "",
  // The creator's Stripe account status, `notStarted` unless the URL names one.
  stripe: parameters.get("stripeStatus") ?? "notStarted",
  // The home page's opportunity row: the sample feed unless `?feed=empty` or `?feed=loading`.
  feed: parameters.get("feed") ?? "sample",
  // Caps how many briefs the row gets, e.g. `?feedSize=3`; all of them by default.
  feedSize: Number(parameters.get("feedSize")) || undefined,
};

function notify() {
  revision += 1;
  for (const listener of listeners) listener();
}

export const fixture = {
  calls,
  queries,
  setSession(updates: Partial<typeof session>) {
    session = { ...session, ...updates };
    notify();
  },
  setGithubLink(githubLink: string) {
    profile = { ...profile, githubLink };
    notify();
  },
  setProfile(updates: Partial<Profile>) {
    profile = { ...profile, ...updates };
    notify();
  },
  setInvites(next: Invite[]) {
    invites = next;
    notify();
  },
  setXAccount(account: XAccount) {
    xAccount = account;
    profile = { ...profile, xId: account?.xUserId };
    notify();
  },
  failNext(name: string) {
    failures.set(name, [...(failures.get(name) ?? []), new Error("Simulated service failure")]);
  },
  delayNext(name: string) {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    delays.set(name, { promise, release });
  },
  release(name: string) {
    delays.get(name)?.release();
    delays.delete(name);
  },
};

export function useConvexAuth() {
  useRevision();
  return { isAuthenticated: session.isAuthenticated, isLoading: session.isLoading };
}

function useRevision() {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => revision,
  );
}

export function useQuery(reference: FunctionReference<"query">, args: unknown) {
  useRevision();
  const subscribed = useSubscription();
  // Like Convex, a component that mounts again starts without the Stripe status:
  // the client drops a query's result once nothing subscribes to it.
  if (args !== "skip" && getFunctionName(reference) === "stripeAccounts:me" && !subscribed) {
    return undefined;
  }
  return queryResult(reference, args);
}

/** False until shortly after mount, the time a fresh subscription takes to return. */
function useSubscription() {
  const [subscribed, setSubscribed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSubscribed(true), 250);
    return () => clearTimeout(timer);
  }, []);
  return subscribed;
}

const client = {
  async query(reference: FunctionReference<"query">, args: unknown) {
    const name = getFunctionName(reference);
    if (delays.has(name)) await delays.get(name)!.promise;
    return queryResult(reference, args);
  },
};

export function useConvex() {
  return client;
}

// The shell's notification panel shares this stable empty page across renders.
const emptyNotifications: never[] = [];

export function usePaginatedQuery(
  reference: FunctionReference<"query">,
  args: unknown,
  options?: unknown,
) {
  useRevision();
  const name = getFunctionName(reference);
  if (name === "opportunities:discover") {
    if (session.feed === "loading") {
      return { results: emptyNotifications, status: "LoadingFirstPage" as const, loadMore() {} };
    }
    // Like a page cut short by the server's row-read cap: empty but not done.
    // The sample feed only arrives once the caller asks for more.
    if (session.feed === "sparse") {
      return {
        results: emptyNotifications,
        status: "CanLoadMore" as const,
        loadMore(numItems: number) {
          calls.push({ name: "opportunities:discover.loadMore", args: { numItems } });
          session = { ...session, feed: "sample" };
          notify();
        },
      };
    }
    return {
      results:
        session.feed === "empty"
          ? emptyNotifications
          : // Like the server: `actedOn: false` drops briefs the creator applied to or claimed.
            ((args as { actedOn?: boolean }).actedOn === false
              ? FEED.filter((brief) => brief.application === null && brief.assignment === null)
              : FEED
            ).slice(0, session.feedSize),
      status: "Exhausted" as const,
      loadMore() {},
    };
  }
  if (args !== "skip" && !queries.some((query) => query.name === name)) {
    queries.push({ name, args: args as Record<string, unknown> });
  }
  if (session.failedQuery === name) throw new Error("Simulated query failure");
  if (args === "skip") {
    return { results: emptyNotifications, status: "LoadingFirstPage" as const, loadMore() {} };
  }
  if (name === "companies:list") {
    return {
      results: stable("companies:list", () => [
        { _id: "company-fixture", _creationTime: 0, name: "Acme Tools", isActive: true },
      ]),
      status: "Exhausted" as const,
      loadMore() {},
    };
  }
  if (name === "invites:list") {
    const { kind } = args as { kind: Invite["kind"] };
    return {
      results: stable(`invites:${kind}`, () => invites.filter((invite) => invite.kind === kind)),
      status: "Exhausted" as const,
      loadMore() {},
    };
  }
  // Notifications and Home's assignment list come from the Home sample data.
  const { initialNumItems = 20 } = (options ?? {}) as { initialNumItems?: number };
  const page = homePage(name, args, initialNumItems);
  if (page === undefined) throw new Error(`Unexpected paginated query: ${name}`);
  return {
    results: stable(`${name}:${JSON.stringify(args)}:${initialNumItems}`, () => page.results),
    status: page.status,
    loadMore() {},
  };
}

// Convex returns the same result until the data changes, and hooks such as
// useStablePaginatedQuery rely on that, so Home's results are cached per revision.
const stableResults = new Map<string, { revision: number; value: unknown }>();
function stable<T>(key: string, compute: () => T): T {
  const cached = stableResults.get(key);
  if (cached?.revision === revision) return cached.value as T;
  const value = compute();
  stableResults.set(key, { revision, value });
  return value;
}

export function useQueries(
  requests: Record<string, { query: FunctionReference<"query">; args: unknown }>,
) {
  useRevision();
  return Object.fromEntries(
    Object.entries(requests).map(([key, { query, args }]) => {
      try {
        return [key, queryResult(query, args)];
      } catch (error) {
        return [key, error];
      }
    }),
  );
}

function queryResult(reference: FunctionReference<"query">, args: unknown) {
  if (args === "skip") return undefined;
  const name = getFunctionName(reference);
  if (!queries.some((query) => query.name === name)) {
    queries.push({ name, args: args as Record<string, unknown> });
  }
  if (session.failedQuery === name) throw new Error("Simulated query failure");
  const home = homeQuery(name, args);
  if (home !== undefined) return stable(`${name}:${JSON.stringify(args)}`, () => home.value);
  if (name === "xAccounts:me") return xAccount;
  if (name === "users:removeMeStatus") return { allowed: true };
  if (name === "stripeCustomers:me") {
    return session.paymentStatus === "loading"
      ? undefined
      : {
          status: session.paymentStatus,
          card:
            session.paymentStatus === "missing"
              ? null
              : {
                  brand: "visa",
                  last4: "4242",
                  expMonth: 12,
                  expYear: session.paymentStatus === "expired" ? 2025 : 2030,
                },
        };
  }
  if (name === "stripeAccounts:me") {
    return session.stripe === "loading" ? undefined : { status: session.stripe };
  }
  if (name === "companies:me") {
    return { _id: "company-fixture", _creationTime: 0, name: "Fixture company", isActive: true };
  }
  if (name === "users:me") {
    if (!session.isAuthenticated) throw new Error("Signed-out visitors must not query users.me");
    if (session.userLoading) return undefined;
    return {
      synced: session.synced,
      role: session.role,
      companyRole: session.companyRole,
      orgId: "company-org",
      userId: "test-user",
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      profilePictureMediaId: profile.profilePictureMediaId,
    };
  }
  if (name === "creators:me") {
    if (session.role !== "creator" || !session.synced || session.userLoading) {
      throw new Error("Only a synced creator must request creators.me");
    }
    return session.profileLoading ? undefined : profile;
  }
  if (name === "creators:myStats") {
    if (session.statsLoading) return undefined;
    // `?stats=none` is a creator who has published nothing the sync has measured.
    return session.stats === "none"
      ? { posts: 0, averageLikes: null }
      : { posts: 128, averageLikes: 1_422 };
  }
  if (name === "creators:myViewActivity") {
    if (session.role !== "creator" || !session.synced || session.userLoading) {
      throw new Error("Only a synced creator must request creators.myViewActivity");
    }
    if (session.activity === "loading") return undefined;
    // Dates are relative to the fixture's own clock; the grid's own spec pins
    // one and asserts the layout. Here it only has to render.
    const today = new Date().toISOString().slice(0, 10);
    return {
      days: session.activity === "none" ? [] : [{ date: today, postsMeasured: 2, newViews: 340 }],
      isPartial: false,
    };
  }
  if (name === "creators:completion") {
    return session.profileLoading
      ? undefined
      : measureProfileCompletion(profile, { xConnected: xAccount?.status === "connected" });
  }
  // The home row's opportunity pop-up reads the same sample briefs and catalogs
  // as the Opportunities feed fixture.
  if (OPPORTUNITY_POPUP_QUERIES.has(name)) {
    const result = readFeedQuery(reference, args);
    if (result === undefined) throw new Error(`Unknown ${name} arguments`);
    return result;
  }
  throw new Error(`Unexpected query: ${name}`);
}

const operations = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>();

function operation(reference: FunctionReference<"mutation" | "action">) {
  const name = getFunctionName(reference);
  if (!operations.has(name)) {
    operations.set(name, async (args) => {
      calls.push({ name, args });
      if (delays.has(name)) await delays.get(name)!.promise;
      const failure = failures.get(name)?.shift();
      if (failure) throw failure;
      if (homeMutation(name, args)) {
        notify();
        return null;
      }
      const INVITE_KINDS: Record<string, Invite["kind"]> = {
        "invites:inviteCreator": "creator",
        "invites:inviteCompanyUser": "companyUser",
        "invites:inviteOperator": "operator",
      };
      if (name in INVITE_KINDS) {
        const kind = INVITE_KINDS[name];
        invites = [
          {
            _id: `invite-${invites.length + 1}`,
            _creationTime: Date.now(),
            workosId: `i_${invites.length + 1}`,
            email: String(args.email),
            kind,
            ...(kind === "companyUser"
              ? {
                  companyId: String(args.companyId),
                  role: args.role as "admin" | "member",
                  company: { companyId: String(args.companyId), name: "Acme Tools" },
                }
              : {}),
            expiresAt: Date.now() + 7 * DAY,
          },
          ...invites,
        ];
        notify();
        return null;
      }
      if (name === "invites:revoke") {
        invites = invites.filter((invite) => invite._id !== args.inviteId);
        notify();
        return null;
      }
      if (name === "users:updateMe") {
        // Like the backend: the first word is the first name and the rest the last.
        const [first = "", ...rest] = String(args.name).trim().split(/\s+/);
        profile = { ...profile, firstName: first, lastName: rest.join(" ") };
        notify();
        return null;
      }
      if (name === "xAccounts:start") {
        return {
          authorizationUrl: "https://x.com/i/oauth2/authorize?state=fixture",
          expiresAt: Date.now() + 600_000,
        };
      }
      if (name === "creators:update") {
        profile = {
          ...profile,
          ...("githubLink" in args
            ? { githubLink: (args.githubLink as string | null) ?? undefined }
            : {}),
          ...("linkedinLink" in args
            ? { linkedinLink: (args.linkedinLink as string | null) ?? undefined }
            : {}),
          ...(args.additionalLinks !== undefined
            ? { additionalLinks: args.additionalLinks as string[] }
            : {}),
          ...(args.dateOfBirth !== undefined ? { dateOfBirth: args.dateOfBirth as number } : {}),
          ...(args.languages !== undefined ? { languages: args.languages as string[] } : {}),
          ...(args.niches !== undefined ? { niches: args.niches as string[] } : {}),
          ...(args.skills !== undefined ? { skills: args.skills as string[] } : {}),
          ...("countryOfResidence" in args
            ? { countryOfResidence: (args.countryOfResidence as string | null) ?? undefined }
            : {}),
          ...("followerRange" in args
            ? { followerRange: (args.followerRange as Profile["followerRange"]) ?? undefined }
            : {}),
        };
        notify();
        return profile;
      }
      if (name === "media:requestUpload") {
        return {
          uploadId: "test-upload",
          url: "https://uploads.example.test/photo",
          fields: { key: "staging/test-photo", policy: "test-policy" },
          expiresAt: Date.now() + 900_000,
        };
      }
      if (name === "media:completeUpload") {
        profile = {
          ...profile,
          profilePictureMediaId: "test-upload" as Id<"mediaUploads">,
        };
        notify();
        return { mediaId: "test-upload", kind: "profile-picture" };
      }
      if (name === "media:getProfilePicture") {
        // The same tiny PNG used by the file-selection tests.
        return {
          contentType: "image/png",
          bytes: Uint8Array.from(
            atob(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==",
            ),
            (character) => character.charCodeAt(0),
          ).buffer,
        };
      }
      if (name === "stripeCustomers:setupPaymentMethod") {
        return {
          url:
            parameters.get("checkout") === "hash"
              ? `${location.origin}${location.pathname}${location.search}#stripe-checkout`
              : `${location.origin}/stripe-checkout?returnPath=${encodeURIComponent(String(args.returnPath))}`,
        };
      }
      if (name === "stripeAccounts:onboardingLink") {
        // Same origin, so the test can watch the browser leave for "Stripe".
        // Echoes `returnPath` so the test can check where Stripe sends them back.
        return {
          url: `${location.origin}/stripe-onboarding?returnPath=${String(args.returnPath)}`,
        };
      }
      if (name === "assignments:claim") return `assignment-${String(args.opportunityId)}`;
      if (name === "assignments:acceptTerms") return null;
      if (name === "applications:create") return `application-${String(args.opportunityId)}`;
      throw new Error(`Unexpected operation: ${name}`);
    });
  }
  return operations.get(name)!;
}

export function useMutation(reference: FunctionReference<"mutation">) {
  const run = operation(reference);
  // Optimistic updates (the star button's) are skipped; the fixture's writes are instant anyway.
  return Object.assign(run, { withOptimisticUpdate: () => run });
}
export const useAction = operation;
