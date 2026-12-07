"use client";

import { useState } from "react";
import { useQuery } from "convex/react";
import { RiDownloadLine } from "@remixicon/react";
import { api } from "@convex/_generated/api";
import { Heatmap } from "@/components/charts/heatmap";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  activityCellName,
  activityCsv,
  activityFileName,
  activityGrid,
  activityTotal,
  activityAveragePerPost,
  activityWindow,
} from "../lib/view-activity";

const count = new Intl.NumberFormat("en-US");

/** The zone the reader's own clock is in; days are cut on its midnights. */
const readerTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function save(name: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Average new views per post per day, 24 weeks of them. Each cell divides the
 * day's new views by the posts that had a reading that day, so the figure tracks
 * how the work performed rather than how much of it there is.
 *
 * Only the creator sees this. A day with no reading is left blank rather than
 * shaded as a zero, because the sync not having run is not the same as a quiet
 * day, and the two would otherwise look identical.
 */
export function CreatorViewActivity() {
  // Held still for the session: the window ends at tomorrow's start, so
  // recomputing it on every render would only churn the query argument.
  const [period] = useState(() => activityWindow(Date.now(), readerTimeZone()));
  const activity = useQuery(api.creators.myViewActivity, {
    from: period.from,
    to: period.to,
    timeZone: period.timeZone,
  });

  if (activity === undefined) {
    return (
      <section aria-label="View activity" className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-body-lg font-medium text-gray-950">View activity</h3>
          <span className="sr-only">Loading view activity</span>
        </div>
        <Skeleton className="h-48 w-full rounded" />
      </section>
    );
  }

  const grid = activityGrid(period, activity.days);
  const total = activityTotal(activity.days);
  const average = activityAveragePerPost(activity.days);
  const measured = activity.days.length;

  return (
    <section aria-label="View activity" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <div className="space-y-1">
          <h3 className="text-body-lg font-medium text-gray-950">View activity</h3>
          <p className="text-body-sm text-gray-500">
            {measured === 0
              ? "No views have been recorded for your posts yet."
              : `${count.format(total)} new views across ${count.format(measured)} measured ` +
                `${measured === 1 ? "day" : "days"}, averaging ` +
                `${count.format(Math.round(average))} per post per day.`}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary-subtle"
          size="sm"
          icon={RiDownloadLine}
          disabled={measured === 0}
          onClick={() => save(activityFileName(period), activityCsv(activity.days))}
        >
          Export CSV
        </Button>
      </div>
      {activity.isPartial && (
        <p role="status" className="text-body-sm text-gray-500">
          You have more history than this grid reads, so these figures are a lower bound.
        </p>
      )}
      {/* 24 columns need room: below this the cells stop being aimable, so the
          grid scrolls sideways rather than shrinking to nothing. */}
      <div className="overflow-x-auto pb-1">
        <Heatmap
          className="min-w-[32rem]"
          rows={grid.rows}
          columns={grid.columns}
          columnNames={grid.columnNames}
          values={grid.values}
          thresholds={grid.thresholds}
          seriesLabel="Avg. new views per post"
          emptyLabel="No reading"
          format={(value) => count.format(Math.round(value))}
          cellName={(row, column) => activityCellName(period.dates[column * 7 + row])}
          aria-label="Average new views per post by day, last 24 weeks"
        />
      </div>
    </section>
  );
}
