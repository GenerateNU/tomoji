import { ANALYTICS_DAY } from "@/features/campaigns/analytics/data";

export type AnalyticsPeriod = "week" | "month" | "all";

/** Calendar periods use the same UTC day boundaries as the analytics charts. */
export function companyAnalyticsPeriod(period: AnalyticsPeriod, now: number) {
  const today = Math.floor(now / ANALYTICS_DAY) * ANALYTICS_DAY;
  const date = new Date(today);
  const from =
    period === "all"
      ? null
      : period === "month"
        ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
        : today - ((date.getUTCDay() + 6) % 7) * ANALYTICS_DAY;
  return { from, to: today + ANALYTICS_DAY };
}
