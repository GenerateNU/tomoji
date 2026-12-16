import { describe, expect, test } from "vitest";
import crons from "../crons";

describe("earnings creation cron", () => {
  test("discovers due earnings every 15 minutes through the internal sweep", () => {
    expect(crons.crons["create due earnings"]).toEqual({
      name: "earningsSchedules:sweep",
      args: [{}],
      schedule: { type: "interval", minutes: 15 },
    });
  });
});

describe("payout approval cron", () => {
  test("checks for due payouts every 15 minutes through the internal mutation", () => {
    expect(crons.crons["approve due payouts"]).toEqual({
      name: "payouts:autoApprove",
      args: [{}],
      schedule: { type: "interval", minutes: 15 },
    });
  });
});

describe("payout charging cron", () => {
  test("charges approved payouts every 15 minutes through the internal mutation", () => {
    expect(crons.crons["charge approved payouts"]).toEqual({
      name: "charging:chargeDue",
      args: [{}],
      schedule: { type: "interval", minutes: 15 },
    });
  });
});

// Each deployment, every PR preview included, runs every cron. Minute crons
// cost 1,440 calls a day each per deployment, so none run more often than this.
test("no cron runs more often than every 15 minutes", () => {
  for (const job of Object.values(crons.crons)) {
    if (job.schedule.type === "interval") {
      expect(job.schedule).not.toHaveProperty("seconds");
      if ("minutes" in job.schedule) expect(job.schedule.minutes).toBeGreaterThanOrEqual(15);
    }
  }
});

test("campaigns have no automatic deadline closure", () => {
  expect(Object.values(crons.crons).map((job) => job.name)).not.toContain("campaigns:closeExpired");
});

describe("opportunity deadline cron", () => {
  test("runs the internal deadline mutation at :00 and :30 UTC", () => {
    expect(crons.crons["close expired opportunities"]).toEqual({
      name: "opportunities:closeExpired",
      args: [{}],
      schedule: { type: "cron", cron: "0,30 * * * *" },
    });
  });
});

describe("application offer expiry cron", () => {
  test("runs the internal expiry mutation at :00 and :30 UTC", () => {
    expect(crons.crons["expire application offers"]).toEqual({
      name: "applications:expireOffers",
      args: [{}],
      schedule: { type: "cron", cron: "0,30 * * * *" },
    });
  });
});

describe("X metrics sync cron", () => {
  test("runs the internal analytics sync daily at 00:00 UTC", () => {
    expect(crons.crons["sync X post metrics"]).toEqual({
      name: "xMetrics:sync",
      args: [{}],
      schedule: { type: "cron", cron: "0 0 * * *" },
    });
  });
});
