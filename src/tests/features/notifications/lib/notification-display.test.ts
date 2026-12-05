import { describe, expect, test } from "vitest";
import type { Doc, Id } from "@convex/_generated/dataModel";
import { notificationHref } from "@/features/notifications/lib/notification-display";

type Notification = Pick<Doc<"notifications">, "type" | "target">;

const applicationId = "application1" as Id<"applications">;
const opportunityId = "opportunity1" as Id<"opportunities">;
const applicationTarget = {
  kind: "application",
  applicationId,
  opportunityId,
} as const;

function href(type: Notification["type"], target: Notification["target"]) {
  return notificationHref({ type, target } as Notification);
}

describe("notificationHref", () => {
  // The creator and the company member both get applicationOfferExpired. The
  // same link suits both: /applications shows each role its own list, and only
  // the creator's view opens the linked offer.
  test.each(["applicationOffered", "applicationOfferExpired"] as const)(
    "%s opens the offer",
    (type) => {
      expect(href(type, applicationTarget)).toBe("/applications?application=application1");
    },
  );

  test.each([
    "applicationRejected",
    "applicationOpportunityFull",
    "applicationOpportunityClosed",
  ] as const)("%s opens the opportunity the creator applied to over their applications", (type) => {
    expect(href(type, applicationTarget)).toBe("/applications?opportunity=opportunity1");
  });

  test.each(["applicationReceived", "applicationDeclined"] as const)(
    "%s, sent to a company member, opens their applications",
    (type) => {
      expect(href(type, applicationTarget)).toBe("/applications");
    },
  );

  test("an opportunity notification, sent to a company member, opens their campaigns", () => {
    expect(href("opportunityClosed", { kind: "opportunity", opportunityId })).toBe("/campaigns");
  });

  test("a campaign notification opens that campaign", () => {
    const campaignId = "campaign1" as Id<"campaigns">;
    expect(href("campaignClosed", { kind: "campaign", campaignId })).toBe("/campaigns/campaign1");
  });

  test("the creator's assignment and submission notifications open the assignment", () => {
    const assignmentId = "assignment1" as Id<"assignments">;
    expect(href("assignmentCancelled", { kind: "assignment", assignmentId })).toBe(
      "/assignments/assignment1",
    );
    expect(
      href("submissionApproved", {
        kind: "submission",
        submissionId: "submission1" as Id<"submissions">,
        assignmentId,
      }),
    ).toBe("/assignments/assignment1");
  });

  test.each(["submissionCreated", "submissionResubmitted"] as const)(
    "%s, sent to a company member, opens their submissions queue",
    (type) => {
      expect(
        href(type, {
          kind: "submission",
          submissionId: "submission1" as Id<"submissions">,
          assignmentId: "assignment1" as Id<"assignments">,
        }),
      ).toBe("/submissions");
    },
  );

  // /assignments is a creator page, so company notifications never link there.
  test.each([
    "applicationAccepted",
    "assignmentClaimed",
    "assignmentTermsAccepted",
    "assignmentTermsDeclined",
  ] as const)("%s, sent to a company member, opens their applications", (type) => {
    expect(
      href(type, { kind: "assignment", assignmentId: "assignment1" as Id<"assignments"> }),
    ).toBe("/applications");
  });

  // payoutPaymentFailed goes to company admins, the rest to operators (and, in
  // the seed, to the demo company admin).
  test.each([
    "payoutPaymentFailed",
    "payoutChargedTwice",
    "payoutDisputeClosed",
    "payoutRefunded",
  ] as const)("%s opens payouts", (type) => {
    expect(
      href(type, { kind: "assignment", assignmentId: "assignment1" as Id<"assignments"> }),
    ).toBe("/payouts");
  });

  // Sent to the creator and operators; the link suits the creator.
  test("payoutDisputed opens the assignment", () => {
    expect(
      href("payoutDisputed", {
        kind: "assignment",
        assignmentId: "assignment1" as Id<"assignments">,
      }),
    ).toBe("/assignments/assignment1");
  });

  test("a type that doesn't match its target has no link", () => {
    expect(href("assignmentClaimed", applicationTarget)).toBeNull();
  });

  test("a dispute notification has no page yet", () => {
    expect(
      href("disputeOpened", {
        kind: "dispute",
        disputeId: "dispute1" as Id<"disputes">,
      }),
    ).toBeNull();
  });

  test("IDs are URL-encoded", () => {
    expect(
      href("applicationOffered", {
        ...applicationTarget,
        applicationId: "a&b" as Id<"applications">,
      }),
    ).toBe("/applications?application=a%26b");
  });
});
