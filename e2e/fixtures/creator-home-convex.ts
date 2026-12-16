import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";

/**
 * Sample data for the creator Home cards, answered through the shared
 * `settings-convex.ts` stub. Each card's data is chosen by the URL:
 *
 * - `?notifications=sample` gives the bell and the Notifications card five
 *   notifications (two unread). Off by default, so other specs keep an empty bell.
 * - `?assignments=empty|loading|many|short` changes the Assignments card's three
 *   sample rows; `short` is a first page cut short with more still to come.
 * - `?earnings=empty|long` changes the Earnings and Posts figures; `long` has the
 *   widest values the post tiles have to fit.
 */
const parameters = new URLSearchParams(location.search);
const modes = {
  notifications: parameters.get("notifications") ?? "empty",
  assignments: parameters.get("assignments") ?? "sample",
  earnings: parameters.get("earnings") ?? "sample",
};

const HOUR = 3_600_000;
const loadedAt = Date.now();
const sampleNow = Date.UTC(2026, 10, 14, 12);

// Payouts over the last two months, oldest first, growing week on week, so the
// latest week always beats the one before.
const PAYOUTS = Array.from({ length: 9 }, (_, index) => ({
  at: loadedAt - (8 - index) * 7 * 24 * HOUR - HOUR,
  amount: 20_000 + index * 15_000,
}));
const TOP_POSTS = [
  {
    postId: "post-1" as Id<"posts">,
    url: "https://x.com/zahra/status/1",
    mediaId: "media-1" as Id<"mediaUploads">,
    amount: 121_100,
    previousAmount: 230_000,
  },
  {
    postId: "post-2" as Id<"posts">,
    url: "https://x.com/zahra/status/2",
    // A post whose draft carried no video, so its tile shows the placeholder.
    mediaId: null,
    amount: 64_000,
    previousAmount: null,
  },
];

let notifications = [
  {
    title: "Your November 1, 2026 – November 7, 2026 earnings have been deposited",
    type: "payoutRefunded",
    isRead: false,
    target: { kind: "assignment", assignmentId: "assignment-1" as Id<"assignments"> },
  },
  {
    title: "Your dispute needs updated information",
    type: "disputeOpened",
    isRead: false,
    target: { kind: "dispute", disputeId: "dispute-1" as Id<"disputes"> },
  },
  {
    title: "Your application for GPT-4 Turbo wasn't selected",
    type: "applicationRejected",
    isRead: true,
    target: {
      kind: "application",
      applicationId: "application-1" as Id<"applications">,
      opportunityId: "opportunity1" as Id<"opportunities">,
    },
  },
  {
    title: "Your post for Design Workflow Walkthrough has been approved",
    type: "submissionApproved",
    isRead: true,
    target: { kind: "assignment", assignmentId: "assignment-2" as Id<"assignments"> },
  },
  {
    title: "An older notification the card leaves to the panel",
    type: "assignmentCancelled",
    isRead: true,
    target: { kind: "assignment", assignmentId: "assignment-3" as Id<"assignments"> },
  },
].map((fields, index) => ({
  ...fields,
  _id: `notification-${index}` as Id<"notifications">,
  _creationTime: sampleNow - [3, 5, 48, 60, 200][index]! * HOUR,
  userId: "test-user" as Id<"users">,
  body: "Open it to see what changed.",
})) as Doc<"notifications">[];

type AssignmentSummary = FunctionReturnType<
  typeof api.assignments.listMineSummaries
>["page"][number];
function assignmentSummary(
  index: number,
  title: string,
  queue: AssignmentSummary["queue"],
): AssignmentSummary {
  return {
    _id: `assignment-${index}` as Id<"assignments">,
    _creationTime: sampleNow - index * 24 * HOUR,
    status: "active",
    companyId: "company-1" as Id<"companies">,
    opportunityId: `opportunity${index}` as Id<"opportunities">,
    title,
    opportunityTitle: "Copilot Workspace",
    companyName: "GitHub",
    companyPictureId: undefined,
    queue,
    next: null,
  };
}
const ASSIGNMENTS = {
  sample: [
    assignmentSummary(1, "How-To Tutorial: Writing UX Copy on a Mobile App", "notStarted"),
    assignmentSummary(2, "Feature Spotlight: Iterating on a Mobile Flow", "changesNeeded"),
    assignmentSummary(3, "Before vs. After: Messy Interview Notes to a Clean Brief", "review"),
  ],
  many: Array.from({ length: 6 }, (_, index) =>
    assignmentSummary(index + 1, `Assignment ${index + 1}`, "notStarted"),
  ),
  empty: [],
} as Record<string, AssignmentSummary[]>;

function payoutSummary({
  from,
  previousFrom,
}: {
  from: number | null;
  previousFrom: number | null;
}) {
  const empty = modes.earnings === "empty";
  const inRange = (at: number, start: number | null, end: number) =>
    (start === null || at >= start) && at < end;
  const current = empty ? [] : PAYOUTS.filter((row) => inRange(row.at, from, Infinity));
  const previous =
    empty || from === null ? [] : PAYOUTS.filter((row) => inRange(row.at, previousFrom, from));
  const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);
  return {
    total: sum(current),
    previousTotal: previousFrom === null ? null : sum(previous),
    earnings: current,
    topPosts: empty
      ? []
      : modes.earnings === "long"
        ? // Cents and a three-digit change, as a real top post can earn.
          [{ ...TOP_POSTS[0], amount: 156_760, previousAmount: 69_000 }]
        : TOP_POSTS,
    isPartial: false,
  };
}

function postSummary({ previousFrom }: { previousFrom: number | null }) {
  const none = { posts: 0, averageViews: null, averageLikes: null };
  const [current, previous] =
    modes.earnings === "empty"
      ? [none, none]
      : modes.earnings === "long"
        ? [
            { posts: 3, averageViews: 1_356_930, averageLikes: 119_785 },
            { posts: 4, averageViews: 7_440, averageLikes: 798 },
          ]
        : [
            { posts: 3, averageViews: 356_930, averageLikes: 19_785 },
            { posts: 4, averageViews: 67_440, averageLikes: 3_798 },
          ];
  return { current, previous: previousFrom === null ? null : previous, isPartial: false };
}

/** Answers Home's plain queries; undefined when the query isn't one of Home's. */
export function homeQuery(name: string, args: unknown): { value: unknown } | undefined {
  if (name === "notifications:unreadCount") {
    const unread = notifications.filter((item) => !item.isRead).length;
    return { value: modes.notifications === "sample" ? unread : 0 };
  }
  if (name === "payouts:summary") {
    return { value: payoutSummary(args as Parameters<typeof payoutSummary>[0]) };
  }
  if (name === "posts:summary") {
    return { value: postSummary(args as Parameters<typeof postSummary>[0]) };
  }
  return undefined;
}

/** Answers Home's paginated queries with their first page; undefined for others. */
export function homePage(
  name: string,
  args: unknown,
  initialNumItems: number,
): { results: unknown[]; status: "LoadingFirstPage" | "CanLoadMore" | "Exhausted" } | undefined {
  if (name === "assignments:listMineSummaries") {
    if (modes.assignments === "loading") return { results: [], status: "LoadingFirstPage" };
    // Like a first page the server's filtering cut short: three rows, more to come.
    if (modes.assignments === "short") {
      return { results: ASSIGNMENTS.sample, status: "CanLoadMore" };
    }
    const rows = ASSIGNMENTS[modes.assignments] ?? ASSIGNMENTS.sample;
    return {
      results: rows.slice(0, initialNumItems),
      status: rows.length > initialNumItems ? "CanLoadMore" : "Exhausted",
    };
  }
  if (name === "notifications:list") {
    if (modes.notifications !== "sample") return { results: [], status: "Exhausted" };
    const { isRead } = args as { isRead?: boolean };
    const matching = notifications.filter((item) => isRead === undefined || item.isRead === isRead);
    return {
      results: matching.slice(0, initialNumItems),
      status: matching.length > initialNumItems ? "CanLoadMore" : "Exhausted",
    };
  }
  return undefined;
}

/** Applies Home's writes; false when the mutation isn't one of Home's. */
export function homeMutation(name: string, args: Record<string, unknown>): boolean {
  if (name !== "notifications:markRead") return false;
  notifications = notifications.map((item) =>
    item._id === args.notificationId ? { ...item, isRead: true } : item,
  );
  return true;
}
