/** "12.4k", "1.2m": a large tally, short enough for a stat tile. */
export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 })
    .format(value)
    .toLowerCase();
}
