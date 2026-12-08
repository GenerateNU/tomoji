// The hi-fi spells dates out in the modal's tables ("Nov 4, 2026").
const mediumDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** "Nov 4, 2026": the date format used across the opportunity modal. */
export function formatModalDate(timestamp: number): string {
  return mediumDate.format(timestamp);
}
