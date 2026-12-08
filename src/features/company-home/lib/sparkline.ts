/** Two readings make a line, not a trend, and one is always drawn flat. */
export const MIN_SPARKLINE_POINTS = 3;

/**
 * The least of its own scale a sparkline will fill. Without a floor the drawing
 * range is the data's own spread, so a tenth of a percent of movement is drawn
 * exactly like a doubling and every quiet week looks like a spike.
 */
const MIN_SPAN = 0.08;

/** The value range to draw between, widened when the series barely moves. */
export function sparklineDomain(values: number[]): { min: number; max: number } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const floor = Math.max(Math.abs(min), Math.abs(max)) * MIN_SPAN || 1;
  if (max - min >= floor) return { min, max };
  const middle = (min + max) / 2;
  return { min: middle - floor / 2, max: middle + floor / 2 };
}
