import { v } from "convex/values";
import { operatorQuery } from "./lib/functions";
import {
  companyActivity,
  getCompanyActivity,
  getOperatorOverview,
  getSignupTrend,
  operatorOverview,
  signupTrend,
} from "./models/operators";

/**
 * Platform-wide counts for the operator home page. Each count stops at
 * `COUNT_CAP` rows and reports `capped: true` rather than scanning a whole
 * table, so the page stays cheap as the product grows.
 */
export const overview = operatorQuery({
  args: {},
  returns: operatorOverview,
  handler: async (ctx) => {
    return await getOperatorOverview(ctx);
  },
});

/**
 * New creators and company users per week. `from` is the start of the first
 * week, chosen by the caller so the buckets match the reader's own weeks.
 */
export const signups = operatorQuery({
  args: { from: v.number() },
  returns: signupTrend,
  handler: async (ctx, { from }) => {
    return await getSignupTrend(ctx, from);
  },
});

/** The busiest companies by active assignments, for the home page ranking. */
export const companiesByActivity = operatorQuery({
  args: { limit: v.number() },
  returns: companyActivity,
  handler: async (ctx, { limit }) => {
    return await getCompanyActivity(ctx, Math.min(Math.max(limit, 1), 20));
  },
});
