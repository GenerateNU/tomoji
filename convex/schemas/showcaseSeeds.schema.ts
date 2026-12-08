import { defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * A receipt for one row the showcase seeder wrote.
 *
 * The clear deletes exactly the rows named here and nothing else, so demo data
 * is never found by guessing at titles or walking a campaign tree. A row with
 * no receipt cannot be deleted, which is what makes the seeder safe to run on a
 * deployment that already holds real data.
 *
 * `docId` is the id as a string rather than a typed id: one table cannot hold a
 * column that is an id into thirty different tables. `table` is checked against
 * the seeder's own allowlist before anything is deleted.
 */
export const showcaseSeedsTable = defineTable({
  runId: v.string(),
  table: v.string(),
  docId: v.string(),
})
  .index("by_runId", ["runId"])
  .index("by_runId_and_table", ["runId", "table"])
  .index("by_docId", ["docId"]);
