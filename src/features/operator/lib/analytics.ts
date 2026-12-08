/** Weeks the signup chart covers, matching `SIGNUP_WEEKS` on the server. */
export const SIGNUP_WEEKS = 12;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/**
 * The Monday the signup chart starts on: far enough back that the current week
 * is the last of `SIGNUP_WEEKS`. Rounded to the day so the query argument holds
 * still as the page sits open, instead of changing on every render.
 *
 * The server measures each bucket as a fixed seven days from here, so a signup
 * within an hour of a boundary can land in the neighbouring week across a
 * daylight-saving change. At this scale that is not worth a zone-aware read.
 */
export function signupWindowStart(now: number): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  // getDay is 0 on Sunday; shift so Monday is 0.
  const sinceMonday = (today.getDay() + 6) % 7;
  return today.getTime() - sinceMonday * DAY_MS - (SIGNUP_WEEKS - 1) * WEEK_MS;
}

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/**
 * X labels for the signup chart. Every third week is named and the rest are
 * blank, so the axis stays readable at phone width. Each week is named from its
 * midday: a fixed seven days drifts an hour across a clock change, which would
 * otherwise print the Sunday before.
 */
export function weekLabels(weeks: { startsAt: number }[]): string[] {
  return weeks.map((week, index) =>
    index % 3 === 0 ? monthDay.format(week.startsAt + DAY_MS / 2) : "",
  );
}
