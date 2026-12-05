import { EARNING_WINDOW_MS } from "./earningsCalculator";
import { DAY_MS } from "./time";

/** The earnings window plus two days for the final metrics observation. */
export const CAMPAIGN_CLOSE_WAIT_MS = EARNING_WINDOW_MS + 2 * DAY_MS;
