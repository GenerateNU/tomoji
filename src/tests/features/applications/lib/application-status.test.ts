import { expect, test } from "vitest";
import { APPLICATION_TAB_STATUSES } from "@convex/models/applications";
import {
  applicationOutcomeTag,
  applicationTab,
} from "@/features/applications/lib/application-status";

test("each status opens the tab the server lists it under", () => {
  for (const [tab, statuses] of Object.entries(APPLICATION_TAB_STATUSES)) {
    for (const status of statuses) expect(applicationTab(status)).toBe(tab);
  }
});

// The pop-up's header: an application that didn't go anywhere says why. A full
// opportunity reads as a rejection, as it does in the Applications table.
test.each([
  ["rejected", { label: "Rejected", tone: "destructive" }],
  ["opportunityFull", { label: "Rejected", tone: "destructive" }],
  ["opportunityClosed", { label: "Opportunity closed", tone: "neutral" }],
] as const)("a %s application gets an outcome tag", (status, tag) => {
  expect(applicationOutcomeTag(status)).toEqual(tag);
});

// Pending reads as "Applied" already, and the offer statuses get the offer's own tag.
test.each(["pending", "offered", "accepted", "declined", "offerExpired"] as const)(
  "a %s application gets no outcome tag",
  (status) => {
    expect(applicationOutcomeTag(status)).toBeNull();
  },
);
