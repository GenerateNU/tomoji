import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Every deployment runs these, each PR preview included. A minute interval costs
// 1,440 calls a day per job per deployment, mostly finding nothing to do, so the
// payout and earnings jobs run every 15 minutes; their work tolerates that delay.
const PAYOUT_INTERVAL = { minutes: 15 };

// Deadlines and closure runs share exact :00/:30 UTC boundaries.
crons.cron("close expired opportunities", "0,30 * * * *", internal.opportunities.closeExpired, {});

// Runs at :00 and :30 UTC, like the opportunity deadline cron. Accept already
// refuses expired offers; this makes the expiry visible in status.
crons.cron("expire application offers", "0,30 * * * *", internal.applications.expireOffers, {});

// Payout review deadlines are exact elapsed times, not half-hour boundaries; a
// payout is approved on the first run after its deadline.
crons.interval("approve due payouts", PAYOUT_INTERVAL, internal.payouts.autoApprove, {});

// Each deliverable keeps its own verification-based earning boundaries.
crons.interval("create due earnings", PAYOUT_INTERVAL, internal.earningsSchedules.sweep, {});

// Charges approved payouts within 15 minutes of approval, since the company is not present.
crons.interval("charge approved payouts", PAYOUT_INTERVAL, internal.charging.chargeDue, {});

// Recovers stalled charges and payouts whose dispute has closed.
crons.interval("recover payout charges", { minutes: 15 }, internal.charging.sweep, {});

// Collects campaign Analytics and required earnings evidence; settlement is separate.
// Does nothing unless
// X_METRICS_SYNC_ENABLED is "true", so personal deployments don't spend X credits.
crons.cron("sync X post metrics", "0 0 * * *", internal.xMetrics.sync, {});

export default crons;
