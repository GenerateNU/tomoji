import { quartileThresholds, type HeatThresholds } from "@/components/charts/paths";

const DAY = 86_400_000;
/** Columns in the grid; 24 weeks of 7 days is 168 cells. */
export const ACTIVITY_WEEKS = 24;
export const ACTIVITY_DAYS = ACTIVITY_WEEKS * 7;

/** Rows, top to bottom. Weeks start on Monday, so the grid ends on a Sunday. */
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export type ActivityDay = { date: string; postsMeasured: number; newViews: number };

const key = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

/**
 * Noon UTC on the given calendar date. Whole days can be added to or taken off
 * it without a daylight-saving shift ever moving it onto another date.
 */
function anchorOf(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 12);
}

const dateOfAnchor = (anchor: number) => new Date(anchor).toISOString().slice(0, 10);

/** How far the zone is ahead of UTC at that instant, in milliseconds. */
function zoneOffset(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(at));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  // Midnight can format as hour 24 rather than 0, which would read as the next day.
  const asUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour") % 24,
    part("minute"),
    part("second"),
  );
  return asUtc - at;
}

/** The instant a calendar date begins in that zone. */
function startOfDay(date: string, timeZone: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day) - zoneOffset(anchorOf(date), timeZone);
}

export type ActivityWindow = {
  /** Query bounds, in Unix milliseconds. */
  from: number;
  to: number;
  timeZone: string;
  /** The 168 calendar dates the grid covers, oldest first. */
  dates: string[];
};

/**
 * The grid's window: 24 Monday-aligned weeks ending with the week `now` falls
 * in. `to` is the start of tomorrow rather than this instant, so the query
 * argument holds still for the whole day instead of changing on every render.
 */
export function activityWindow(now: number, timeZone: string): ActivityWindow {
  const today = key(timeZone).format(new Date(now));
  const todayAnchor = anchorOf(today);
  // getUTCDay is 0 on Sunday; shift so Monday is 0.
  const sinceMonday = (new Date(todayAnchor).getUTCDay() + 6) % 7;
  const firstAnchor = todayAnchor - (sinceMonday + (ACTIVITY_WEEKS - 1) * 7) * DAY;
  const dates = Array.from({ length: ACTIVITY_DAYS }, (_, index) =>
    dateOfAnchor(firstAnchor + index * DAY),
  );
  return {
    from: startOfDay(dates[0], timeZone),
    to: startOfDay(dateOfAnchor(todayAnchor + DAY), timeZone),
    timeZone,
    dates,
  };
}

export type ActivityGrid = {
  rows: string[];
  columns: string[];
  columnNames: string[];
  /** values[weekday][week]; null is a day with no reading. */
  values: (number | null)[][];
  thresholds?: HeatThresholds;
};

const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "Sat, Dec 6, 2026", for a cell's tooltip. */
export const activityCellName = (date: string) => fullDate.format(new Date(anchorOf(date)));

/**
 * What one post gained on average that day. Dividing by the posts actually read
 * keeps the figure about how the work performed rather than how much of it
 * there is: a creator with thirty posts would otherwise always outrank one with
 * three, however well either was doing.
 */
export const dayAverage = (day: ActivityDay) =>
  day.postsMeasured === 0 ? 0 : day.newViews / day.postsMeasured;

/**
 * Lays the measured days into the grid. A date the query did not return had no
 * reading, which is not a day that brought no views, so it stays null and the
 * cell reads as such.
 */
export function activityGrid(window: ActivityWindow, days: ActivityDay[]): ActivityGrid {
  const measured = new Map(days.map((day) => [day.date, day]));
  const values = WEEKDAYS.map((_, weekday) =>
    Array.from({ length: ACTIVITY_WEEKS }, (_, week) => {
      const date = window.dates[week * 7 + weekday];
      const day = measured.get(date);
      return day === undefined ? null : dayAverage(day);
    }),
  );
  // Label a column with the month only where that month's first week starts, so
  // the axis reads as a timeline rather than 24 repeats.
  let previousMonth = "";
  const columns = Array.from({ length: ACTIVITY_WEEKS }, (_, week) => {
    const month = window.dates[week * 7].slice(0, 7);
    if (month === previousMonth) return "";
    previousMonth = month;
    return monthName.format(new Date(anchorOf(window.dates[week * 7])));
  });
  return {
    rows: WEEKDAYS,
    columns,
    columnNames: Array.from(
      { length: ACTIVITY_WEEKS },
      (_, week) => `Week of ${activityCellName(window.dates[week * 7])}`,
    ),
    values,
    thresholds: quartileThresholds(days.map(dayAverage)),
  };
}

const CSV_HEADER = "date,posts_measured,total_new_views,average_new_views";

/**
 * One row per day that had a reading. Days with none are left out rather than
 * exported as zero, which would read as "measured, and nothing happened".
 */
export function activityCsv(days: ActivityDay[]): string {
  const rows = days.map((day) =>
    [day.date, day.postsMeasured, day.newViews, Math.round(dayAverage(day) * 100) / 100].join(","),
  );
  return [CSV_HEADER, ...rows].join("\n");
}

/** Total new views across the window, for the summary line above the grid. */
export const activityTotal = (days: ActivityDay[]) =>
  days.reduce((sum, day) => sum + day.newViews, 0);

/**
 * The mean of the daily per-post averages, over the days that had a reading.
 * Averaging the daily averages rather than dividing the two totals keeps every
 * measured day worth the same, instead of letting a day the sync happened to
 * read more posts on carry the figure.
 */
export const activityAveragePerPost = (days: ActivityDay[]) =>
  days.length === 0 ? 0 : days.reduce((sum, day) => sum + dayAverage(day), 0) / days.length;

export const activityFileName = (window: ActivityWindow) =>
  `view-activity-${window.dates[0]}-to-${window.dates[ACTIVITY_DAYS - 1]}.csv`;
